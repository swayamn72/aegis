-- Keep legacy listings accessible and respect games staff have already hidden.
INSERT INTO games (slug, name, sort) VALUES
    ('valorant', 'VALORANT', -5),
    ('bgmi', 'BGMI', -4),
    ('counter-strike-2', 'Counter-Strike 2', -3),
    ('mobile-legends', 'Mobile Legends', -2),
    ('free-fire-max', 'Free Fire MAX', -1)
ON CONFLICT DO NOTHING;
