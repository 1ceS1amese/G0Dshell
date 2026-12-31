mod activity;
mod logs;
mod parsers;

use crate::{
    ssh::{Pool, pool::Output},
    *,
};
pub(crate) use activity::Activity;
use anyhow::{Result, ensure};
pub(crate) use logs::Logs;
use sbm_parser::script;
use std::sync::Arc;

fn sudo(enabled: bool) -> &'static str {
    if enabled { "sudo -n " } else { "" }
}
fn unit_arg(s: &str) -> Result<String> {
    quoted(s, b"@._:-")
}
fn container_args(runtime: &str, id: &str) -> Result<(String, String)> {
    ensure!(
        matches!(runtime, "docker" | "podman"),
        "Unknown container runtime"
    );
    Ok((format!("'{runtime}'"), quoted(id, b"_.-")?))
}
fn quoted(s: &str, allowed: &[u8]) -> Result<String> {
    ensure!(
        !s.is_empty()
            && !s.starts_with('-')
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || allowed.contains(&c)),
        "Invalid remote argument"
    );
    Ok(format!("'{s}'"))
}
fn kill_command(pid: u32, force: bool, use_sudo: bool) -> Result<String> {
    ensure!(pid > 0 && pid <= i32::MAX as u32, "Invalid process ID");
    Ok(format!(
        "{}kill -{} '{pid}'",
        sudo(use_sudo),
        if force { "KILL" } else { "TERM" }
    ))
}

impl Output {
    fn warning(&self) -> Option<String> {
        if !self.stderr.is_empty() {
            Some(self.stderr.clone())
        } else if self.status != Some(0) {
            Some(format!(
                "Remote command failed (exit status {:?})",
                self.status
            ))
        } else {
            None
        }
    }
}
impl Pool {
    async fn query(self: &Arc<Self>, id: &str, cmd: &str) -> Result<Output> {
        self.connected(id)
            .await?
            .capture(script::posix(&format!("export LC_ALL=C; {cmd}")))
            .await
    }
    async fn action(self: &Arc<Self>, id: &str, cmd: String) -> Result<()> {
        let output = self.query(id, &cmd).await?;
        ensure!(
            output.status == Some(0),
            "{}",
            output.warning().unwrap_or_default()
        );
        Ok(())
    }
    pub async fn wb_list_processes(self: &Arc<Self>, id: &str) -> Result<ProcessListResult> {
        let output = self
            .query(id, "ps -eww -o pid=,user=,pcpu=,pmem=,rss=,stat=,args=")
            .await?;
        Ok(ProcessListResult {
            host_id: id.into(),
            collected_at: now(),
            items: output.stdout.lines().filter_map(parsers::process).collect(),
            warning: output.warning(),
        })
    }
    pub async fn wb_kill_process(
        self: &Arc<Self>,
        id: &str,
        pid: u32,
        force: bool,
        use_sudo: bool,
    ) -> Result<()> {
        self.action(id, kill_command(pid, force, use_sudo)?).await
    }
    pub async fn wb_list_services(self: &Arc<Self>, id: &str) -> Result<ServiceListResult> {
        let output=self.query(id,r#"if ! command -v systemctl >/dev/null || [ ! -d /run/systemd/system ]; then echo "systemd is unavailable" >&2; exit 1; fi
 [ "$(id -u)" = 0 ] || echo "Service changes may require sudo" >&2
 systemctl list-units --all --type=service --no-pager --no-legend --plain --full"#).await?;
        Ok(ServiceListResult {
            host_id: id.into(),
            collected_at: now(),
            available: output.status == Some(0),
            items: output.stdout.lines().filter_map(parsers::service).collect(),
            warning: output.warning(),
        })
    }
    pub async fn wb_service_action(
        self: &Arc<Self>,
        id: &str,
        unit: &str,
        action: ServiceAction,
        use_sudo: bool,
    ) -> Result<()> {
        let verb = match action {
            ServiceAction::Start => "start",
            ServiceAction::Stop => "stop",
            ServiceAction::Restart => "restart",
            ServiceAction::Reload => "reload",
        };
        self.action(
            id,
            format!(
                "{}systemctl --no-ask-password '{verb}' {}",
                sudo(use_sudo),
                unit_arg(unit)?
            ),
        )
        .await
    }
    pub async fn wb_list_containers(
        self: &Arc<Self>,
        id: &str,
        use_sudo: bool,
    ) -> Result<ContainerListResult> {
        let cmd = r#"for bin in docker podman; do
 if command -v "$bin" >/dev/null; then
 echo "$bin"
 PREFIX"$bin" ps -a --format '{{.ID}}	{{.Names}}	{{.Image}}	{{.State}}	{{.Status}}	{{.Ports}}'
 exit $?
 fi
 done
 echo "Docker and Podman are unavailable" >&2; exit 1"#
            .replace("PREFIX", sudo(use_sudo));
        let output = self.query(id, &cmd).await?;
        let mut lines = output.stdout.lines();
        let runtime = lines.find(|v| matches!(*v, "docker" | "podman"));
        let items = lines
            .filter_map(|line| parsers::container(line, runtime?))
            .collect();
        Ok(ContainerListResult {
            host_id: id.into(),
            collected_at: now(),
            runtime: runtime.map(str::to_owned),
            items,
            warning: output.warning(),
        })
    }
    pub async fn wb_container_action(
        self: &Arc<Self>,
        id: &str,
        runtime: &str,
        container_id: &str,
        action: ContainerAction,
        use_sudo: bool,
    ) -> Result<()> {
        let (runtime, container) = container_args(runtime, container_id)?;
        let verb = match action {
            ContainerAction::Start => "start",
            ContainerAction::Stop => "stop",
            ContainerAction::Restart => "restart",
        };
        self.action(
            id,
            format!("{}{runtime} '{verb}' {container}", sudo(use_sudo)),
        )
        .await
    }
    pub async fn wb_list_network(
        self: &Arc<Self>,
        id: &str,
        use_sudo: bool,
    ) -> Result<NetworkListResult> {
        let cmd=r#"if [ "$(id -u)" != 0 ] && [ -z "PREFIX" ]; then echo "Process details may require sudo" >&2; fi
 if command -v ss >/dev/null && PREFIXss -tulpn; then exit 0; fi
 echo "ss unavailable or failed, trying netstat" >&2
 PREFIXnetstat -tulpn"#.replace("PREFIX",sudo(use_sudo));
        let output = self.query(id, &cmd).await?;
        Ok(NetworkListResult {
            host_id: id.into(),
            collected_at: now(),
            items: output.stdout.lines().filter_map(parsers::socket).collect(),
            warning: output.warning(),
        })
    }
    pub async fn wb_probe_env(self: &Arc<Self>, id: &str) -> Result<EnvProbeResult> {
        let output = self
            .query(
                id,
                r#"procs=$(ps -e -o comm=)
 probe() {
 name=$1; pattern=$2; arg=$3; shift 3
 active=no; path=""; version=""
 if printf '%s\n' "$procs" | grep -Eq "^($pattern)$"; then active=yes; fi
 if [ "$name" = systemd ] && [ -d /run/systemd/system ]; then active=yes; fi
 for binary in "$@"; do
 path=$(command -v "$binary") || continue
 version=$("$path" "$arg" 2>&1 | head -n 1 | tr '\t' ' ')
 break
 done
 printf '%s\t%s\t%s\t%s\n' "$name" "$active" "$path" "$version"
 }
 probe nginx nginx -v nginx
 probe caddy caddy version caddy
 probe mysql 'mysqld|mariadbd' --version mysql mariadb mysqld mariadbd
 probe postgresql 'postgres|postmaster' --version psql postgres pg_config
 probe redis redis-server --version redis-server redis-cli
 probe docker dockerd --version docker dockerd
 probe podman podman --version podman
 probe systemd systemd --version systemctl systemd"#,
            )
            .await?;
        Ok(EnvProbeResult {
            host_id: id.into(),
            collected_at: now(),
            items: output.stdout.lines().filter_map(parsers::probe).collect(),
            warning: output.warning(),
        })
    }
}

#[test]
fn reject_injection_and_option_arguments() {
    for bad in [
        "", "--help", "-a", "a b", "a\nb", "a;b", "a'b", "a|b", "$(id)", "*", "a/b", "a&b",
    ] {
        assert!(unit_arg(bad).is_err());
        assert!(container_args("docker", bad).is_err());
    }
    assert!(container_args("podman;id", "abc").is_err());
    assert!(container_args("podman", "a:b").is_err());
    assert!(kill_command(0, false, false).is_err());
    assert_eq!(
        kill_command(42, true, true).unwrap(),
        "sudo -n kill -KILL '42'"
    );
    assert_eq!(unit_arg("sshd@2.service").unwrap(), "'sshd@2.service'");
}
