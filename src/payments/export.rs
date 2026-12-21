use super::checkout::{DB, db_error, mode};
use super::records::{BAD, Result, audit};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    env,
    io::{BufWriter, Write},
    sync::OnceLock,
};

const HEADER: &str = "# TCS/TDS rates: set by the operator after CA advice\r\n";
const COLUMNS: &str = "date,type,receipt_number,payment_id,booking,player,coach,total,offer_price,service_fee,seller_fee,aegis_fee,gst_in_fee,refund,coach_share,paid_out,reversed,tcs,tds,status";
static RATES: OnceLock<[i64; 2]> = OnceLock::new();

fn rate(name: &'static str) -> std::result::Result<i64, &'static str> {
    match env::var(name) {
        Err(env::VarError::NotPresent) => Ok(0),
        value => value
            .ok()
            .and_then(|s| s.parse().ok())
            .filter(|n| (0..=200).contains(n))
            .ok_or("AEGIS_TCS_BPS and AEGIS_TDS_BPS must be integers between 0 and 200."),
    }
}

pub(super) fn init() -> std::result::Result<(), &'static str> {
    RATES
        .set([rate("AEGIS_TCS_BPS")?, rate("AEGIS_TDS_BPS")?])
        .map_err(|_| "Rates already initialized.")
}

fn tax(base: i64, bps: i64) -> i64 {
    ((i128::from(base) * i128::from(bps) + 5000) / 10000) as i64
}
fn rupees(paise: i64) -> String {
    format!("{}.{:02}", paise / 100, paise % 100)
}

fn line(out: &mut String, cells: impl IntoIterator<Item = impl AsRef<str>>) {
    for (index, cell) in cells.into_iter().enumerate() {
        if index > 0 {
            out.push(',')
        }
        let s = cell.as_ref();
        out.push('"');
        if s.trim_start().starts_with(['=', '+', '-', '@']) || s.starts_with(['\t', '\r', '\n']) {
            out.push('\'')
        }
        out.push_str(&s.replace('"', "\"\""));
        out.push('"');
    }
    out.push_str("\r\n");
}

#[derive(sqlx::FromRow)]
struct Event {
    id: i64,
    at: i64,
    date: String,
    kind: String,
    number: Option<String>,
    payment_id: String,
    title: String,
    player: String,
    coach: String,
    price: i64,
    player_fee: i64,
    seller_fee: i64,
    fee: i64,
    gst: i64,
    coach_share: i64,
    amount: i64,
    status: String,
}

impl Event {
    fn append(&self, out: &mut String, [tcs, tds]: [i64; 2]) {
        // Only the capture row carries quote amounts. Summing each money
        // column across the month thus counts every event exactly once.
        let event = |kind| if self.kind == kind { self.amount } else { 0 };
        let quote = |amount| {
            if self.kind == "payment" {
                rupees(amount)
            } else {
                "0.00".into()
            }
        };
        let paid = event("payout");
        line(
            out,
            [
                &self.date,
                &self.kind,
                self.number.as_deref().unwrap_or_default(),
                &self.payment_id,
                &self.title,
                &self.player,
                &self.coach,
                &rupees(event("payment")),
                &quote(self.price),
                &quote(self.player_fee),
                &quote(self.seller_fee),
                &quote(self.fee),
                &quote(self.gst),
                &rupees(event("refund")),
                &quote(self.coach_share),
                &rupees(paid),
                &rupees(event("reversal")),
                &rupees(tax(paid, tcs)),
                &rupees(tax(paid, tds)),
                &self.status,
            ],
        );
    }
}

fn month(s: &str) -> Result<(i32, i32)> {
    let (y, m) = s.split_once('-').ok_or(BAD)?;
    if y.len() != 4 || m.len() != 2 || !y.bytes().chain(m.bytes()).all(|b| b.is_ascii_digit()) {
        return Err(BAD);
    }
    Ok((
        y.parse()
            .ok()
            .filter(|v| (1970..=9999).contains(v))
            .ok_or(BAD)?,
        m.parse().ok().filter(|v| (1..=12).contains(v)).ok_or(BAD)?,
    ))
}

async fn page(
    db: &PgPool,
    actor: Option<&str>,
    env: &str,
    period: &str,
    after: &Value,
) -> Result<(String, Value)> {
    let (year, month) = month(period)?;
    let (at, id) = if after.is_null() {
        (i64::MIN, 0)
    } else {
        (
            after["at"].as_i64().ok_or(BAD)?,
            after["id"]
                .as_str()
                .and_then(|s| s.parse::<i64>().ok())
                .ok_or(BAD)?,
        )
    };
    let mut tx = db.begin().await.map_err(db_error)?;
    if let Some(me) = actor {
        audit(&mut tx, me, "payments-export", period).await?;
    }
    let mut rows:Vec<Event>=sqlx::query_as("SELECT e.*,
        to_char(to_timestamp(e.at) AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS') AS date
        FROM payment_export e
        WHERE env=$1 AND at>=extract(epoch FROM (make_date($2,$3,1)::timestamp AT TIME ZONE 'Asia/Kolkata'))::bigint
          AND at<extract(epoch FROM ((make_date($2,$3,1)+interval '1 month') AT TIME ZONE 'Asia/Kolkata'))::bigint
          AND (at,id)>($4,$5) ORDER BY at,id LIMIT 101")
        .bind(env).bind(year).bind(month).bind(at).bind(id).fetch_all(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    let next = if rows.len() > 100 {
        json!({"at":rows[99].at,"id":rows[99].id.to_string()})
    } else {
        Value::Null
    };
    rows.truncate(100);
    let mut csv = String::new();
    if after.is_null() {
        csv.push_str(HEADER);
        line(&mut csv, COLUMNS.split(','));
    }
    let rates = *RATES.get().ok_or(DB)?;
    for row in rows {
        row.append(&mut csv, rates)
    }
    Ok((csv, next))
}

pub(crate) async fn staff(db: &PgPool, me: &str, input: &Value) -> Result<Value> {
    let (csv, next) = page(
        db,
        Some(me),
        mode(),
        input["month"].as_str().ok_or(BAD)?,
        &input["after"],
    )
    .await?;
    Ok(json!({"csv":csv,"next":next}))
}

pub(crate) async fn cli(args: &[String]) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let usage = "Usage: aegis payments-export YYYY-MM <file.csv>";
    let [period, path] = args else {
        return Err(usage.into());
    };
    month(period).map_err(|_| usage)?;
    init()?;
    // The operator needs no provider credentials.
    let env = match env::var("AEGIS_PAYMENTS").as_deref() {
        Ok("fake") => "fake",
        Ok("test") => "test",
        _ => return Err("Choose AEGIS_PAYMENTS=fake or test for the ledger to export.".into()),
    };
    crate::market::init().await?;
    let db = crate::market::pool().ok_or("Database unavailable.")?;
    let mut file = BufWriter::new(std::fs::File::create_new(path)?);
    let mut cursor = Value::Null;
    loop {
        let (csv, next) = page(db, None, env, period, &cursor)
            .await
            .map_err(|(_, msg)| msg)?;
        file.write_all(csv.as_bytes())?;
        if next.is_null() {
            break;
        }
        cursor = next;
    }
    file.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quote_and_protect_cells() {
        let mut csv = String::new();
        line(&mut csv, ["=x", "+x", "-x", "@x", "a,\"b\"\nc", "  =x", ""]);
        assert_eq!(
            csv,
            "\"'=x\",\"'+x\",\"'-x\",\"'@x\",\"a,\"\"b\"\"\nc\",\"'  =x\",\"\"\r\n"
        );
    }
    #[test]
    fn rounding_in_paise() {
        assert_eq!(tax(12750, 0), 0);
        assert_eq!(tax(12750, 100), 128);
        assert_eq!(tax(12749, 100), 127);
        assert_eq!(rupees(tax(12750, 200)), "2.55");
        assert_eq!(rupees(0), "0.00");
    }
    #[test]
    fn strict_month() {
        assert_eq!(month("2026-12"), Ok((2026, 12)));
        for s in ["2026-00", "2026-13", "2026-1", "2026-02-01", "2026-+1"] {
            assert!(month(s).is_err())
        }
    }
}
