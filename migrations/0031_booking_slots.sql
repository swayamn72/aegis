-- Room for ten start times a day across the 90-day publishing horizon.
-- 0015 dropped the original check and its replacement took the same generated name.
ALTER TABLE coach_profiles DROP CONSTRAINT coach_profiles_slots_check,
    ADD CONSTRAINT coach_profiles_slots_check CHECK (cardinality(slots) <= 900);
