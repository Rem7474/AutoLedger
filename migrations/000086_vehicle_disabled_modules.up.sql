-- The optional modules (tires, carpools, comparison) hidden for a vehicle, for everyone who opens it on any device.
ALTER TABLE vehicles ADD COLUMN disabled_modules TEXT[] NOT NULL DEFAULT '{}'
    CHECK (disabled_modules <@ ARRAY['tires', 'carpools', 'comparison']::TEXT[]);
