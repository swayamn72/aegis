use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    pub handle: String,
    goal: Goal,
    pace: Pace,
    time: PlayTime,
    // Older clients and saved profiles omit this; they get the original blue mascot.
    #[serde(default)]
    mascot: Mascot,
}

#[derive(Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Mascot {
    #[default]
    Blue,
    Orange,
    Yellow,
    Red,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Goal {
    Teammates,
    Coach,
    Pro,
    Teach,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Pace {
    Casual,
    Focused,
    Competitive,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum PlayTime {
    Morning,
    Afternoon,
    Evening,
    Night,
    Flexible,
}

impl Profile {
    pub fn parse(bytes: &[u8]) -> Result<Self, &'static str> {
        let mut input: Self = serde_json::from_slice(bytes)
            .map_err(|_| "Choose your goal, play style and usual time.")?;
        input.handle = input.handle.trim().to_owned();
        if !(3..=20).contains(&input.handle.len())
            || !input
                .handle
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Err("Use 3–20 letters, numbers or underscores.");
        }
        Ok(input)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = r#""handle":"player_1","goal":"coach","pace":"casual","time":"night""#;

    #[test]
    fn mascot_roundtrips() {
        for (name, mascot) in [
            ("blue", Mascot::Blue),
            ("orange", Mascot::Orange),
            ("yellow", Mascot::Yellow),
            ("red", Mascot::Red),
        ] {
            let json = format!(r#"{{{BASE},"mascot":"{name}"}}"#);
            let profile = Profile::parse(json.as_bytes()).unwrap();
            assert_eq!(profile.mascot, mascot);
            let saved = serde_json::to_value(&profile).unwrap();
            assert_eq!(saved["mascot"], name);
        }
    }

    #[test]
    fn rejects_unsupported_mascot() {
        let json = format!(r#"{{{BASE},"mascot":"green"}}"#);
        assert!(Profile::parse(json.as_bytes()).is_err());
    }

    #[test]
    fn missing_mascot_defaults_to_blue() {
        let json = format!("{{{BASE}}}");
        let profile = Profile::parse(json.as_bytes()).unwrap();
        assert_eq!(profile.mascot, Mascot::Blue);
        let saved = serde_json::to_value(&profile).unwrap();
        assert_eq!(saved["mascot"], "blue");
    }
}
