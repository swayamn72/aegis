//! Private marketplace preferences chosen after sign-up: an Aegi and self-reported ranks.
//! Separate from training onboarding (`profile`), public player cards and recruitment posts.
use crate::{accounts::SIGN_IN, market::DB_ERROR};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, types::Json};

type Fail = (u16, &'static str);
type Res = Result<Value, Fail>;

const MAX_GAMES: usize = 10;
// The website draws the first four. The app draws the rest and maps the old names to them.
const MASCOTS: [&str; 16] = [
    "play", "yellow", "orange", "red", "mint", "violet", "berry", "blaze", "pixel", "sunny",
    "frost", "shadow", "lime", "royal", "rosie", "cosmo",
];
/// Broad categories from before named titles. They have no ranks of their own.
const GENRES: [&str; 8] = [
    "tactical-fps",
    "battle-royale",
    "moba",
    "fighting",
    "sports",
    "racing",
    "card-battler",
    "other",
];

/// The only list of valid ranks. Renaming or removing one needs a migration of saved profiles.
#[rustfmt::skip]
fn ranks(slug: &str) -> &'static [&'static str] {
    match slug {
        "valorant" => &[
            "Unranked", "Iron 1", "Iron 2", "Iron 3", "Bronze 1", "Bronze 2", "Bronze 3",
            "Silver 1", "Silver 2", "Silver 3", "Gold 1", "Gold 2", "Gold 3",
            "Platinum 1", "Platinum 2", "Platinum 3", "Diamond 1", "Diamond 2", "Diamond 3",
            "Ascendant 1", "Ascendant 2", "Ascendant 3", "Immortal 1", "Immortal 2", "Immortal 3",
            "Radiant",
        ],
        "bgmi" => &[
            "Unranked", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Crown", "Ace",
            "Ace Master", "Ace Dominator", "Conqueror",
        ],
        "counter-strike-2" => &[
            "Unranked", "Silver I", "Silver II", "Silver III", "Silver IV", "Silver Elite",
            "Silver Elite Master", "Gold Nova I", "Gold Nova II", "Gold Nova III",
            "Gold Nova Master", "Master Guardian I", "Master Guardian II",
            "Master Guardian Elite", "Distinguished Master Guardian", "Legendary Eagle",
            "Legendary Eagle Master", "Supreme Master First Class", "The Global Elite",
        ],
        "mobile-legends" => &[
            "Unranked", "Warrior", "Elite", "Master", "Grandmaster", "Epic", "Legend", "Mythic",
            "Mythical Honor", "Mythical Glory", "Mythical Immortal",
        ],
        "free-fire-max" => &[
            "Unranked", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Heroic",
            "Elite Heroic", "Master", "Elite Master", "Grandmaster",
        ],
        // Titles staff add later.
        _ => &["Unranked", "Beginner", "Intermediate", "Advanced", "Expert"],
    }
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Game {
    slug: String,
    rank: String,
}

struct Title {
    slug: String,
    name: String,
    active: bool,
}

impl Title {
    fn json(&self) -> Value {
        let mut item = json!({"slug":self.slug,"name":self.name,"ranks":ranks(&self.slug)});
        if !self.active {
            item["hidden"] = true.into();
        }
        item
    }
}

pub fn mascot(input: &Value) -> Result<&str, Fail> {
    input["mascot"]
        .as_str()
        .filter(|s| MASCOTS.contains(s))
        .ok_or((400, "Choose an Aegi."))
}

fn parse(input: &Value) -> Result<(&str, Vec<Game>), Fail> {
    let mascot = mascot(input)?;
    let bad: Fail = (400, "Choose a game and rank for each entry.");
    let items = input["games"].as_array().ok_or(bad)?;
    if items.len() > MAX_GAMES {
        return Err((400, "Choose up to 10 games."));
    }
    let mut games: Vec<Game> = Vec::with_capacity(items.len());
    for item in items {
        let field = |name: &str| item[name].as_str().map(str::to_owned).ok_or(bad);
        let game = Game {
            slug: field("slug")?,
            rank: field("rank")?,
        };
        if games.iter().any(|g| g.slug == game.slug) {
            return Err((400, "Choose each game once."));
        }
        games.push(game);
    }
    Ok((mascot, games))
}

fn check(games: &[Game], catalog: &[Title]) -> Result<(), Fail> {
    for game in games {
        if !catalog.iter().any(|t| t.slug == game.slug) {
            return Err((400, "Choose an available game."));
        }
        if !ranks(&game.slug).contains(&game.rank.as_str()) {
            return Err((400, "Choose a rank from the list for each game."));
        }
    }
    Ok(())
}

async fn load(db: &mut PgConnection, id: &str) -> Result<(String, Vec<Game>), Fail> {
    let row: Option<(String, Json<Vec<Game>>)> =
        sqlx::query_as("SELECT mascot,games FROM player_profiles WHERE account_id=$1")
            .bind(id)
            .fetch_optional(db)
            .await
            .map_err(|_| DB_ERROR)?;
    Ok(row.map_or_else(
        || (MASCOTS[0].to_owned(), Vec::new()),
        |(mascot, games)| (mascot, games.0),
    ))
}

/// Active titles, plus hidden ones this player already saved. The table is staff-curated and
/// small, so no limit can drop a saved title.
async fn catalog(db: &mut PgConnection, saved: &[Game]) -> Result<Vec<Title>, Fail> {
    let genres: Vec<&str> = GENRES.to_vec();
    let slugs: Vec<&str> = saved.iter().map(|g| g.slug.as_str()).collect();
    let rows: Vec<(String, String, bool)> = sqlx::query_as(
        "SELECT slug,name,active FROM games
         WHERE slug<>ALL($1) AND (active OR slug=ANY($2)) ORDER BY sort,name",
    )
    .bind(genres)
    .bind(slugs)
    .fetch_all(db)
    .await
    .map_err(|_| DB_ERROR)?;
    Ok(rows
        .into_iter()
        .map(|(slug, name, active)| Title { slug, name, active })
        .collect())
}

pub async fn get(db: &PgPool, id: &str, username: &str) -> Res {
    let mut conn = db.acquire().await.map_err(|_| DB_ERROR)?;
    let (mascot, games) = load(&mut conn, id).await?;
    let titles = catalog(&mut conn, &games).await?;
    let titles: Vec<Value> = titles.iter().map(Title::json).collect();
    Ok(json!({"username":username,"mascot":mascot,"games":games,"catalog":titles}))
}

pub async fn save(db: &PgPool, id: &str, username: &str, input: &Value) -> Res {
    // A different tab may have replaced the session since the form opened.
    if input["username"] != username {
        return Err(SIGN_IN);
    }
    let (mascot, games) = parse(input)?;
    let mut tx = db.begin().await.map_err(|_| DB_ERROR)?;
    // Serialize saves with each other, suspension and account closure.
    sqlx::query(
        "SELECT 1 FROM account_users WHERE id=$1 AND suspended_at IS NULL FOR NO KEY UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| DB_ERROR)?
    .ok_or(SIGN_IN)?;
    let (_, saved) = load(&mut tx, id).await?;
    check(&games, &catalog(&mut tx, &saved).await?)?;
    sqlx::query(
        "INSERT INTO player_profiles (account_id,mascot,games) VALUES ($1,$2,$3)
         ON CONFLICT (account_id) DO UPDATE SET mascot=excluded.mascot,games=excluded.games",
    )
    .bind(id)
    .bind(mascot)
    .bind(Json(games))
    .execute(&mut *tx)
    .await
    .map_err(|_| DB_ERROR)?;
    tx.commit().await.map_err(|_| DB_ERROR)?;
    Ok(json!({"ok":true}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn title(slug: &str, active: bool) -> Title {
        Title {
            slug: slug.into(),
            name: slug.into(),
            active,
        }
    }

    fn game(slug: &str, rank: &str) -> Game {
        Game {
            slug: slug.into(),
            rank: rank.into(),
        }
    }

    #[test]
    fn ranks_start_unranked_and_are_unique() {
        for slug in [
            "valorant",
            "bgmi",
            "counter-strike-2",
            "mobile-legends",
            "free-fire-max",
            "added-later",
        ] {
            let list = ranks(slug);
            assert_eq!(list[0], "Unranked", "{slug}");
            assert!(
                list.iter().enumerate().all(|(i, r)| !list[..i].contains(r)),
                "{slug}"
            );
        }
        assert!(ranks("valorant").contains(&"Diamond 2"));
        assert!(ranks("bgmi").contains(&"Gold"));
    }

    #[test]
    fn parse_keeps_order_and_allows_no_games() {
        let input = json!({"mascot":"red","games":[
            {"slug":"valorant","rank":"Diamond 2"},{"slug":"bgmi","rank":"Gold"}]});
        let (mascot, games) = parse(&input).unwrap();
        assert_eq!(mascot, "red");
        assert_eq!(games, [game("valorant", "Diamond 2"), game("bgmi", "Gold")]);
        for mascot in MASCOTS {
            assert!(parse(&json!({"mascot":mascot,"games":[]})).is_ok());
        }
    }

    #[test]
    fn parse_rejects_malformed_input() {
        for mascot in [json!(null), json!("blue"), json!("Play"), json!(1)] {
            assert!(parse(&json!({"mascot":mascot,"games":[]})).is_err());
        }
        let entry = json!({"slug":"bgmi","rank":"Gold"});
        for games in [
            json!(null),
            json!({}),
            json!("bgmi"),
            json!(["bgmi"]),
            json!([["bgmi", "Gold"]]),
            json!([null]),
            json!([{"slug":"bgmi"}]),
            json!([{"slug":"bgmi","rank":3}]),
            json!([{"slug":1,"rank":"Gold"}]),
            json!([entry, {"slug":"bgmi","rank":"Ace"}]),
        ] {
            assert!(
                parse(&json!({"mascot":"play","games":games})).is_err(),
                "{games}"
            );
        }
        let many = |n: usize| -> Vec<Value> {
            (0..n)
                .map(|i| json!({"slug":format!("game-{i}"),"rank":"Unranked"}))
                .collect()
        };
        assert!(parse(&json!({"mascot":"play","games":many(10)})).is_ok());
        assert!(parse(&json!({"mascot":"play","games":many(11)})).is_err());
    }

    #[test]
    fn games_and_ranks_must_match_the_catalog() {
        let titles = [title("valorant", true), title("bgmi", false)];
        assert!(check(&[], &titles).is_ok());
        assert!(check(&[game("valorant", "Diamond 2")], &titles).is_ok());
        // Hidden titles reach the catalog only when already saved.
        assert!(check(&[game("bgmi", "Gold")], &titles).is_ok());
        assert!(check(&[game("bgmi", "Gold")], &titles[..1]).is_err());
        for (slug, rank) in [
            ("valorant", "Conqueror"),
            ("valorant", "diamond 2"),
            ("valorant", ""),
            ("other", "Unranked"),
        ] {
            assert!(
                check(&[game(slug, rank)], &titles).is_err(),
                "{slug} {rank}"
            );
        }
    }

    #[test]
    fn only_hidden_titles_are_flagged() {
        assert!(title("bgmi", true).json().get("hidden").is_none());
        assert_eq!(title("bgmi", false).json()["hidden"], true);
    }

    #[tokio::test]
    async fn stale_forms_and_bad_input_fail_before_queries() {
        let db = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        for username in [json!(null), json!("ace"), json!("@Ace"), json!(1)] {
            let input = json!({"username":username,"mascot":"play","games":[]});
            assert_eq!(save(&db, "id", "Ace", &input).await, Err(SIGN_IN));
        }
        let input = json!({"username":"Ace","mascot":"green","games":[]});
        assert_eq!(save(&db, "id", "Ace", &input).await.unwrap_err().0, 400);
    }
}
