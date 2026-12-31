use super::*;
use crate::collector::{ServerBox, TelemetryCollector};
use sbm_parser::commands as c;
use std::{collections::HashMap, time::Instant};

#[derive(Default)]
pub(crate) struct Activity {
    collector: ServerBox,
    last: Option<(Instant, HashMap<String, (u64, u64)>)>,
}

fn mounts(text: &str) -> Vec<DiskMount> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let filesystem = fields.next()?.to_owned();
            let total_bytes = fields.next()?.parse::<u64>().ok()?.checked_mul(1024)?;
            let used_bytes = fields.next()?.parse::<u64>().ok()?.checked_mul(1024)?;
            fields.next()?;
            let used_percent = fields.next()?.strip_suffix('%')?.parse::<u32>().ok()? as f64;
            let mount_point = fields.collect::<Vec<_>>().join(" ").replace("\\040", " ");
            if mount_point.is_empty() {
                return None;
            }
            Some(DiskMount {
                filesystem,
                total_bytes,
                used_bytes,
                used_percent,
                mount_point,
            })
        })
        .collect()
}

impl Activity {
    fn parse(&mut self, id: &str, output: &str, at: Instant) -> Result<ActivitySample> {
        let raw = script::parse_script_output(output);
        let frame = self.collector.parse(id, output, at)?;
        let disks = mounts(raw.get("mounts").map_or("", String::as_str));
        let mut counters = HashMap::new();
        for line in raw.get("io").into_iter().flat_map(|v| v.lines()) {
            let f: Vec<_> = line.split_whitespace().collect();
            if f.len() >= 10
                && let (Ok(r), Ok(w)) = (f[5].parse::<u64>(), f[9].parse::<u64>())
            {
                counters.insert(f[0].to_owned(), (r, w));
            }
        }
        let (mut read, mut write) = (0., 0.);
        if let Some((prev, old)) = &self.last {
            let seconds = at.saturating_duration_since(*prev).as_secs_f64();
            for (device, (r, w)) in &counters {
                if seconds > 0.
                    && let Some((a, b)) = old.get(device)
                {
                    read += r.saturating_sub(*a) as f64 * 512. / seconds;
                    write += w.saturating_sub(*b) as f64 * 512. / seconds;
                }
            }
        }
        self.last = Some((at, counters));
        Ok(ActivitySample {
            host_id: id.into(),
            collected_at: frame.collected_at,
            cpu_percent: frame.cpu_percent,
            mem_used_bytes: frame.mem_used_bytes,
            mem_total_bytes: frame.mem_total_bytes,
            swap_used_bytes: frame.swap_used_bytes,
            swap_total_bytes: frame.swap_total_bytes,
            disk_read_bytes_per_sec: read.round() as u64,
            disk_write_bytes_per_sec: write.round() as u64,
            net_rx_bytes_per_sec: frame.net_rx_bytes_per_sec,
            net_tx_bytes_per_sec: frame.net_tx_bytes_per_sec,
            load_avg: frame.load_avg,
            uptime_text: frame.uptime_text,
            disks,
        })
    }
}

impl Pool {
    pub async fn wb_poll_activity(self: &Arc<Self>, id: &str) -> Result<ActivitySample> {
        let slot = self.connected(id).await?;
        let mut state = slot.activity.lock().await;
        let mut cmd = String::from("export LC_ALL=C");
        for (name, part) in [
            (c::CPU, "head -n 1 /proc/stat"),
            (c::MEM, "cat /proc/meminfo"),
            (c::NET, "cat /proc/net/dev"),
            (c::UPTIME, "uptime"),
            ("mounts", "df -P -k"),
            // Count whole physical devices, excluding partitions and stacked devices.
            (
                "io",
                r#"while read -r major minor dev rest; do case "$dev" in loop*|ram*|zram*|dm-*|md*) continue;; esac; [ -d "/sys/block/$dev" ] && echo "$dev $major $minor $rest"; done </proc/diskstats"#,
            ),
        ] {
            cmd.push_str(&format!("; echo {}; {part}", script::cmd_marker(name)));
        }
        let raw = slot.exec(script::posix(&cmd)).await?;
        state.parse(id, &raw, Instant::now())
    }
}

#[test]
fn mount_and_io_deltas() -> Result<()> {
    let mut a = Activity::default();
    let frame = |i| {
        format!(
            "{}\ncpu 2 0 0 5 0 0 0 0 0 0\n{}\nsda 8 0 1 2 {i} 4 5 6 {i}\n{}\nFilesystem etc\n/dev/vda 10 5 5 50% /\nx 20 5 15 25% /home/a b\n",
            script::cmd_marker(c::CPU),
            script::cmd_marker("io"),
            script::cmd_marker("mounts")
        )
    };
    let at = Instant::now();
    let first = a.parse("a", &frame(10), at)?;
    assert_eq!(first.disks[1].mount_point, "/home/a b");
    assert_eq!(first.disks[0].used_bytes, 5120);
    assert_eq!(first.disk_read_bytes_per_sec, 0);
    let second = a.parse("a", &frame(14), at + std::time::Duration::from_secs(2))?;
    assert_eq!(second.disk_write_bytes_per_sec, 1024);
    Ok(())
}
