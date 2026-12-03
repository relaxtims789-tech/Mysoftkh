-- Times when staff may check in and check out, per work schedule (working days only). NULL = no limit.
ALTER TABLE work_schedules
  ADD COLUMN check_in_from  time,
  ADD COLUMN check_in_to    time,
  ADD COLUMN check_out_from time,
  ADD COLUMN check_out_to   time;
