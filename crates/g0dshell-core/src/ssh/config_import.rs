use crate::SshConfigCandidate;
use anyhow::{Context, Result};
use ssh2_config::{ParseRule, SshConfig};
use std::{
    collections::HashSet,
    fs::File,
    io::{BufRead, BufReader},
};

pub fn import() -> Result<Vec<SshConfigCandidate>> {
    let path = dirs::home_dir()
        .context("Missing home directory")?
        .join(".ssh/config");
    if !path.try_exists()? {
        return Ok(vec![]);
    }
    parse(BufReader::new(File::open(path)?))
}

fn parse(mut reader: impl BufRead) -> Result<Vec<SshConfigCandidate>> {
    let config = SshConfig::default()
        .parse(&mut reader, ParseRule::ALLOW_UNKNOWN_FIELDS)
        .map_err(|_| anyhow::anyhow!("Could not parse SSH configuration"))?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for clause in config.get_hosts().iter().flat_map(|h| &h.pattern) {
        let alias = &clause.pattern;
        if clause.negated || alias.contains(['*', '?']) || !seen.insert(alias.to_ascii_lowercase())
        {
            continue;
        }
        let p = config.query(alias);
        out.push(SshConfigCandidate {
            alias: alias.clone(),
            host: p
                .host_name
                .unwrap_or_else(|| alias.clone())
                .replace("%h", alias),
            port: p.port.unwrap_or(22),
            username: p.user.unwrap_or_else(|| {
                std::env::var("USERNAME")
                    .or_else(|_| std::env::var("USER"))
                    .unwrap_or_default()
            }),
            key_path: p.identity_file.and_then(|paths| {
                paths
                    .first()
                    .map(|path| path.to_string_lossy().into_owned())
            }),
            proxy_jump: p
                .proxy_jump
                .map(|j| j.join(","))
                .filter(|j| !j.eq_ignore_ascii_case("none")),
        });
    }
    Ok(out)
}

#[test]
fn aliases_inherit_defaults() -> Result<()> {
    let hosts=parse(&b"Host prod west\n HostName 192.0.2.1\n ProxyJump bastion\n IdentityFile ~/.ssh/id_test\nHost * !bad\n Port 2222\n User ops\n"[..])?;
    assert_eq!(hosts.len(), 2);
    assert_eq!(hosts[1].host, "192.0.2.1");
    assert_eq!(hosts[0].port, 2222);
    assert_eq!(hosts[0].username, "ops");
    assert!(hosts[0].key_path.as_ref().unwrap().ends_with("id_test"));
    assert_eq!(hosts[0].proxy_jump.as_deref(), Some("bastion"));
    Ok(())
}
