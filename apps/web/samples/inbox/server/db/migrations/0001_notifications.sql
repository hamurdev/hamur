create table notifications (
  id text primary key,
  recipient_type text not null,
  recipient_id text not null,
  notification text not null,
  data text not null,
  read_at text,
  created_at text not null
);

create index notifications_recipient on notifications (recipient_type, recipient_id, created_at);
create index notifications_unread on notifications (recipient_type, recipient_id, created_at) where read_at is null;
