use crate::*;

pub(super) fn process(line: &str) -> Option<ProcessItem> {
    let mut f = line.split_whitespace();
    let pid = f.next()?.parse().ok()?;
    let user = f.next()?.into();
    let cpu_percent = f.next()?.parse().ok()?;
    let mem_percent = f.next()?.parse().ok()?;
    let rss_bytes = f.next()?.parse::<u64>().ok()?.saturating_mul(1024);
    let state = f.next()?.into();
    Some(ProcessItem {
        pid,
        user,
        cpu_percent,
        mem_percent,
        rss_bytes,
        state,
        command: f.collect::<Vec<_>>().join(" "),
    })
}
pub(super) fn service(line: &str) -> Option<ServiceItem> {
    let mut f = line.trim_start_matches([' ', '●', '*']).split_whitespace();
    let name = f.next()?;
    if !name.ends_with(".service") {
        return None;
    }
    Some(ServiceItem {
        name: name.into(),
        load_state: f.next()?.into(),
        active_state: f.next()?.into(),
        sub_state: f.next()?.into(),
        description: f.collect::<Vec<_>>().join(" "),
    })
}
pub(super) fn container(line: &str, runtime: &str) -> Option<ContainerItem> {
    let mut f = line.splitn(6, '\t');
    Some(ContainerItem {
        id: f.next()?.into(),
        name: f.next()?.into(),
        image: f.next()?.into(),
        state: f.next()?.to_ascii_lowercase(),
        status: f.next()?.into(),
        ports: f.next()?.into(),
        runtime: runtime.into(),
    })
}
pub(super) fn socket(line: &str) -> Option<NetworkSocketItem> {
    let f: Vec<_> = line.split_whitespace().collect();
    let proto = *f.first()?;
    if !matches!(proto, "tcp" | "udp" | "tcp6" | "udp6") {
        return None;
    }
    let (state, local, peer, rest) = match f.as_slice() {
        [_, rx, _, l, p, tail @ ..] if rx.parse::<u64>().is_ok() => {
            if proto.starts_with("udp") {
                ("UNCONN", l, p, tail)
            } else {
                (*tail.first()?, l, p, &tail[1..])
            }
        }
        [_, state, _, _, l, p, tail @ ..] => (*state, l, p, tail),
        _ => return None,
    };
    Some(NetworkSocketItem {
        proto: proto.into(),
        state: state.into(),
        local_addr: (*local).into(),
        peer_addr: (*peer).into(),
        process: rest.join(" "),
    })
}
pub(super) fn probe(line: &str) -> Option<EnvServiceProbe> {
    let mut f = line.splitn(4, '\t');
    let name = f.next()?.into();
    let active = f.next()? == "yes";
    let path = f.next()?;
    let version = f.next()?;
    Some(EnvServiceProbe {
        name,
        installed: active || !path.is_empty(),
        active,
        version: (!version.is_empty()).then(|| version.into()),
        detail: (!path.is_empty()).then(|| path.into()),
    })
}

#[test]
fn linux_tables() {
    let p = process(" 42 root 4.0 0.5 123 S+ nginx -g daemon").unwrap();
    assert_eq!(
        (p.rss_bytes, p.command.as_str()),
        (125952, "nginx -g daemon")
    );
    assert_eq!(
        service("● a.service loaded failed failed Bad unit")
            .unwrap()
            .description,
        "Bad unit"
    );
    assert_eq!(
        container("123\tbox\talpine\trunning\tUp 2 hours\t", "docker")
            .unwrap()
            .ports,
        ""
    );
    assert_eq!(
        socket("tcp LISTEN 0 128 [::]:22 [::]:* users:((sshd))")
            .unwrap()
            .local_addr,
        "[::]:22"
    );
    assert_eq!(
        socket("udp 0 0 0.0.0.0:53 0.0.0.0:* 1/dns")
            .unwrap()
            .process,
        "1/dns"
    );
    assert!(probe("mysql\tyes\t/usr/bin/mariadb\tv1").unwrap().active);
    assert!(socket("Netid State Recv-Q").is_none());
}
