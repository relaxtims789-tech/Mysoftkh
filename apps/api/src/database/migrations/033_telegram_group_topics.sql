-- Telegram groups with Topics: where each kind of message goes, e.g. {"leave_staff": {"id": 12, "name": "..."}}.
-- Keys: attendance (check-ins and check-outs), leave_staff, leave_manager. A missing key = the General topic.
ALTER TABLE telegram_groups ADD COLUMN topics jsonb NOT NULL DEFAULT '{}';
