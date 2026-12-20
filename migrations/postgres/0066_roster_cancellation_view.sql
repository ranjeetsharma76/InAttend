-- Preserve roster history while excluding cancelled shifts from operational reads.
CREATE VIEW active_shift_rosters AS SELECT * FROM shift_rosters WHERE status <> 'Cancelled';
