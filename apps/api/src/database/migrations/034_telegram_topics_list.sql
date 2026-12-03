-- Topics of a Telegram group as their own list: name, and the messages each one gets. thread_id 0 = General, which
-- gets everything no other topic takes. Kinds: check_in, check_out, leave_staff, leave_manager, correction.
CREATE TABLE telegram_group_topics (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id   uuid NOT NULL REFERENCES telegram_groups(id) ON DELETE CASCADE,
  thread_id  bigint NOT NULL DEFAULT 0,
  name       text,
  gets       text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, thread_id)
);
INSERT INTO telegram_group_topics (group_id, thread_id, name) SELECT id, 0, 'General' FROM telegram_groups;
INSERT INTO telegram_group_topics (group_id, thread_id, name, gets)
SELECT g.id, (e.value->>'id')::bigint, max(e.value->>'name'), array_agg(k.kind)
  FROM telegram_groups g
  CROSS JOIN LATERAL jsonb_each(g.topics) e
  CROSS JOIN LATERAL unnest(CASE WHEN e.key = 'attendance' THEN ARRAY['check_in', 'check_out'] ELSE ARRAY[e.key] END) AS k(kind)
 GROUP BY g.id, (e.value->>'id')::bigint;
ALTER TABLE telegram_groups DROP COLUMN topics;
