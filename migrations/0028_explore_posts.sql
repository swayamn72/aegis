-- Recruitment posts the author chose to show to everyone, including guests.
-- Every existing post and invite stays private and keeps the player card rules.
ALTER TABLE team_posts ADD is_public BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX team_explore ON team_posts (created DESC, id DESC) WHERE is_public;

-- An application to a public post needs no player card, so it never reveals a hidden one.
-- Stored on the invite because the post is purged long before an accepted chat ends.
ALTER TABLE team_invites ADD via_public BOOLEAN NOT NULL DEFAULT false;
