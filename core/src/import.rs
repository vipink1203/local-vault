//! Reads the CSV file that LastPass exports. Written from its published column names and tested with invented rows only.
use crate::item::{Item, Kind, Old};
use crate::{Error, Result};
use zeroize::Zeroizing;

/// LastPass writes some characters as web codes. Returns None when there is nothing to change.
fn plain(s: &str) -> Option<String> {
    let t = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
    (t != s).then_some(t)
}

pub fn read(bytes: &[u8], now: i64) -> Result<Vec<Item>> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let mut r = csv::ReaderBuilder::new().flexible(true).from_reader(bytes);
    let head = r.headers().map_err(|_| wrong())?.clone();
    let col = |n: &str| head.iter().position(|h| h.trim().eq_ignore_ascii_case(n));
    let (Some(url), Some(user), Some(pw), Some(name)) = (col("url"), col("username"), col("password"), col("name")) else { return Err(wrong()) };
    let (totp, extra, group, fav) = (col("totp"), col("extra"), col("grouping"), col("fav"));
    let mut out = vec![];
    for (n, rec) in r.records().enumerate() {
        let rec = rec.map_err(|_| Error::Invalid(format!("Row {} of the file could not be read. Nothing was imported.", n + 2)))?;
        let get = |c: Option<usize>| c.and_then(|c| rec.get(c)).unwrap_or("");
        if rec.iter().all(|f| f.trim().is_empty()) { continue }
        let text = |c| { let s = get(c); plain(s).unwrap_or_else(|| s.to_string()) };
        let mut i = Item::default();
        i.name = text(Some(name));
        i.folder = text(group).replace('\\', " / ");
        i.fav = get(fav) == "1";
        (i.created, i.changed) = (now, now);
        let notes = Zeroizing::new(text(extra));
        if get(Some(url)) == "http://sn" {
            i.kind = Kind::Note;
            if notes.starts_with("NoteType:Credit Card") { card(&mut i, &notes) } else { i.notes = notes.to_string() }
        } else {
            i.url = text(Some(url));
            if i.url == "http://" { i.url.clear() }
            i.user = text(Some(user));
            let raw = get(Some(pw));
            match plain(raw) {
                // The untouched text stays in history in case the code really was part of the password.
                Some(p) => { i.pw = p; i.history.push(Old { pw: raw.to_string(), at: now }) }
                None => i.pw = raw.to_string(),
            }
            i.totp = get(totp).trim().to_string();
            i.notes = notes.to_string();
        }
        if i.name.trim().is_empty() { i.name = match crate::checks::host(&i.url) {
            // An entry for a phone app has no website, but its address still names the app.
            h if h.is_empty() => url::Url::parse(&i.url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_else(|| "Untitled".into()),
            h => h,
        } }
        out.push(i);
    }
    if out.is_empty() { Err(Error::invalid("The file has no items in it.")) } else { Ok(out) }
}
fn wrong() -> Error { Error::invalid("This does not look like a LastPass export. Choose the CSV file that LastPass gave you.") }

fn card(i: &mut Item, notes: &str) {
    const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    i.kind = Kind::Card;
    let mut lines = notes.lines().skip(1);
    let mut left = vec![];
    while let Some(l) = lines.next() {
        let (k, v) = l.split_once(':').unwrap_or(("", l));
        match k {
            "Name on Card" => i.holder = v.into(),
            "Number" => i.number = v.into(),
            "Security Code" => i.cvv = v.into(),
            "Expiration Date" => {
                let (m, y) = v.split_once(',').unwrap_or((v, ""));
                // The last two characters of the year, counted by character so a multi-byte year cannot split a codepoint.
                let last2 = || { let c: Vec<char> = y.chars().collect(); c[c.len() - 2..].iter().collect::<String>() };
                i.expiry = match MONTHS.iter().position(|x| *x == m) { Some(p) if y.chars().count() >= 2 => format!("{:02} / {}", p + 1, last2()), _ => v.trim_matches(',').into() };
            }
            // Notes come last and may run over several lines.
            "Notes" => { left.extend((!v.is_empty()).then_some(v)); left.extend(lines.by_ref()); }
            "Language" | "Type" | "Start Date" if v.trim_matches(',').is_empty() || k == "Language" => {}
            _ if !l.trim().is_empty() => left.push(l),
            _ => {}
        }
    }
    i.notes = left.join("\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    const HEAD: &str = "url,username,password,totp,extra,name,grouping,fav\n";
    fn one(row: &str) -> Item { read(format!("{HEAD}{row}").as_bytes(), 1).unwrap().remove(0) }
    #[test]
    fn logins_with_awkward_text() {
        let i = one("https://example.com/login,sam,\"a,\"\"b\nc\",GEZDGNBV,\"two\nlines\",Example,Work\\Tools,1\n");
        assert!(i.pw == "a,\"b\nc" && i.notes == "two\nlines" && i.fav && i.folder == "Work / Tools" && i.totp == "GEZDGNBV" && i.history.is_empty());
        let i = one("https://example.com,sam,a&amp;b&lt;c,,,Example,,0\n");
        assert!(i.pw == "a&b<c" && i.history[0].pw == "a&amp;b&lt;c");
        assert!(one("https://www.example.com,sam,x,,,,,0\n").name == "example.com");
        assert!(one("android://aGFzaA==@com.example.cash/,sam,x,,,,,0\n").name == "com.example.cash");
        assert!(one("https://example.com,sam,пароль🔑,,,Ünï,,0\n").pw == "пароль🔑");
    }
    #[test]
    fn notes_and_cards() {
        let i = one("http://sn,,,,\"NoteType:Credit Card\nLanguage:en-US\nName on Card:Sam Doe\nType:Visa\nNumber:4111111111111111\nSecurity Code:123\nStart Date:,\nExpiration Date:April,2029\nNotes:first\nsecond: line\",Card,Money,0\n");
        assert!(i.kind == Kind::Card && i.holder == "Sam Doe" && i.number.ends_with("1111") && i.cvv == "123" && i.expiry == "04 / 29");
        assert_eq!(i.notes, "Type:Visa\nfirst\nsecond: line");
        let i = one("http://sn,,,,\"NoteType:Wi-Fi Password\nSSID:Home\",Wifi,,0\n");
        assert!(i.kind == Kind::Note && i.notes.contains("SSID:Home"));
    }
    #[test]
    fn wrong_files_are_refused() {
        assert!(read(b"a,b\n1,2\n", 1).is_err() && read(b"", 1).is_err() && read(HEAD.as_bytes(), 1).is_err());
        assert_eq!(read(format!("\u{feff}{HEAD}https://a.example,u,p,,,A,,0\n\n").as_bytes(), 1).unwrap().len(), 1);
    }
}
