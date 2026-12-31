use super::*;
use crate::now;
use anyhow::Context;
use sbm_parser::{
    SystemType, commands as c, parse_status, script,
    types::{CpuCore, NetIface, cpu_used_percent, net_speed},
};

struct Frame {
    at: Instant,
    cpu: CpuCore,
    net: Vec<NetIface>,
}

#[derive(Default)]
pub struct ServerBox {
    previous: Option<Frame>,
}

fn physical(name: &str) -> bool {
    name != "lo"
        && !["docker", "veth", "br-", "virbr"]
            .iter()
            .any(|p| name.starts_with(p))
}

impl TelemetryCollector for ServerBox {
    fn command(&self) -> String {
        // Keep only the aggregate CPU row and root filesystem. All arguments
        // are constants, independent of host metadata or terminal input.
        let parts = [
            (c::CPU, "head -n 1 /proc/stat"),
            ("cores", "grep -c ^cpu[0-9] /proc/stat"),
            (
                c::CPU_BRAND,
                r#"grep -E "^(model name|CPU implementer|CPU part)" /proc/cpuinfo | head -n 3"#,
            ),
            (c::MEM, r#"grep -E "^(Mem|Swap)" /proc/meminfo"#),
            (c::NET, "cat /proc/net/dev"),
            (c::DISK, "df -Pk /"),
            (c::UPTIME, "uptime"),
            (c::HOST, "hostname"),
            (
                c::SYS,
                r#"grep ^PRETTY_NAME /etc/os-release || grep ^PRETTY_NAME /usr/lib/os-release; echo __SBM_UNAME__; uname -rm"#,
            ),
        ];
        let mut body = String::from("export LC_ALL=C");
        for (key, cmd) in parts {
            body.push_str(&format!("; echo {}; {cmd}", script::cmd_marker(key)));
        }
        script::posix(&body)
    }

    fn parse(&mut self, id: &str, output: &str, at: Instant) -> Result<HostMetrics> {
        let raw = script::parse_script_output(output);
        let status = parse_status(SystemType::Linux, &raw);
        let cpu = status
            .cpu
            .into_iter()
            .find(|c| c.id == "cpu")
            .context("Missing Linux CPU counters")?;
        let net: Vec<_> = status
            .net
            .into_iter()
            .filter(|n| physical(&n.device))
            .collect();
        let mut m = HostMetrics {
            host_id: id.into(),
            collected_at: now(),
            os_info: status.sys.unwrap_or_else(|| "Linux".into()),
            hostname: status.host.unwrap_or_default(),
            kernel: status.kernel.unwrap_or_default(),
            uptime_text: status.uptime.unwrap_or_default(),
            load_avg: status.load_avg.unwrap_or_default(),
            cpu_model: status
                .cpu_brand
                .first()
                .map(|x| x.0.clone())
                .unwrap_or_default(),
            cpu_cores: raw
                .get("cores")
                .and_then(|v| v.trim().parse().ok())
                .unwrap_or(1),
            ..Default::default()
        };
        if let Some(mem) = status.mem {
            m.mem_total_bytes = mem.total.saturating_mul(1024);
            m.mem_used_bytes = mem.total.saturating_sub(mem.avail).saturating_mul(1024);
        }
        if let Some(swap) = status.swap {
            m.swap_total_bytes = swap.total.saturating_mul(1024);
            m.swap_used_bytes = swap.total.saturating_sub(swap.free).saturating_mul(1024);
        }
        if let Some(root) = status.disks.iter().find(|d| d.mount == "/") {
            m.root_disk_total_bytes = root.size.saturating_mul(1024);
            m.root_disk_used_bytes = root.used.saturating_mul(1024);
        }
        if let Some(pre) = &self.previous {
            if cpu.total() > pre.cpu.total() && cpu.idle >= pre.cpu.idle {
                m.cpu_percent = cpu_used_percent(&pre.cpu, &cpu).clamp(0., 100.);
            }
            let elapsed = at.saturating_duration_since(pre.at).as_secs_f64();
            for nic in &net {
                if let Some((rx, tx)) = pre
                    .net
                    .iter()
                    .find(|old| old.device == nic.device)
                    .and_then(|old| net_speed(old, nic, elapsed))
                {
                    m.net_rx_bytes_per_sec =
                        m.net_rx_bytes_per_sec.saturating_add(rx.round() as u64);
                    m.net_tx_bytes_per_sec =
                        m.net_tx_bytes_per_sec.saturating_add(tx.round() as u64);
                }
            }
        }
        self.previous = Some(Frame { at, cpu, net });
        Ok(m)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn sample(os: &str, t: u64) -> String {
        let mut net = "Inter-| Receive | Transmit\n face |bytes |bytes\n".to_owned();
        for dev in ["lo", "docker0", "veth0", "br-xyz", "virbr1", "eth0", "ens3"] {
            net.push_str(&format!(
                "{dev}: {} 1 0 0 0 0 0 0 {} 1 0 0 0 0 0 0\n",
                100 * t,
                200 * t
            ));
        }
        let mut result = String::new();
        for (k,v) in [
            (c::CPU,format!("cpu {} 0 0 {} 0 0 0 0 0 0",25*t,75*t)),
            ("cores","4".into()),
            (c::CPU_BRAND,"model name : Test CPU".into()),
            (c::MEM,"MemTotal: 1000 kB\nMemAvailable: 600 kB\nMemFree: 100 kB\nSwapTotal: 200 kB\nSwapFree: 50 kB\nSwapCached: 0 kB".into()),
            (c::DISK,"Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/vda1 2000 500 1500 25% /".into()),
            (c::NET,net),
            (c::SYS,format!("PRETTY_NAME=\"{os}\"\n__SBM_UNAME__\n6.8 x86_64")),
            (c::HOST,"box".into()),
            (c::UPTIME," 09:23:15 up 2 days,  1:10,  1 user,  load average: 0.50, 0.20, 0.10".into()),
        ] {result.push_str(&format!("{}\n{v}\n",script::cmd_marker(k)));}
        result
    }

    #[test]
    fn linux_metrics_and_deltas() -> Result<()> {
        for distro in ["Debian GNU/Linux 12 (bookworm)", "Alpine Linux v3.20"] {
            let mut adapter = ServerBox::default();
            let at = Instant::now();
            let first = adapter.parse("id", &sample(distro, 1), at)?;
            assert_eq!(first.cpu_percent, 0.);
            assert_eq!(first.net_rx_bytes_per_sec, 0);
            assert_eq!(first.kernel, "6.8");
            assert_eq!(first.cpu_cores, 4);
            assert_eq!(first.mem_used_bytes, 400 * 1024);
            assert_eq!(first.swap_used_bytes, 150 * 1024);
            assert_eq!(first.root_disk_used_bytes, 500 * 1024);
            assert_eq!(first.load_avg, [0.5, 0.2, 0.1]);
            let second =
                adapter.parse("id", &sample(distro, 2), at + Duration::from_millis(500))?;
            assert_eq!(second.cpu_percent, 25.);
            assert_eq!(
                (second.net_rx_bytes_per_sec, second.net_tx_bytes_per_sec),
                (400, 800)
            );
            let reset = adapter.parse("id", &sample(distro, 0), at + Duration::from_secs(1))?;
            assert_eq!((reset.cpu_percent, reset.net_rx_bytes_per_sec), (0., 0));
        }
        Ok(())
    }

    #[test]
    fn read_only_command_and_incomplete_frame() {
        let mut a = ServerBox::default();
        let cmd = a.command();
        assert!(cmd.starts_with("sh -c '") && !cmd.contains('>') && !cmd.contains("/tmp"));
        assert!(a.parse("id", "login banner", Instant::now()).is_err());
    }
}
