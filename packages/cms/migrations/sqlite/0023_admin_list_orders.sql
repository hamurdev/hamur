create index cms_entries_published on cms_entries (tenant_id, collection, hidden, trashed_at, coalesce(published_at, created_at), id);
create index cms_entries_recent on cms_entries (tenant_id, hidden, trashed_at, updated_at, id);
create index cms_entries_scheduled on cms_entries (tenant_id, hidden, trashed_at, published_at, id) where status = 'scheduled';
create index cms_entries_review on cms_entries (tenant_id, hidden, trashed_at, updated_at, id) where review = 'requested';
