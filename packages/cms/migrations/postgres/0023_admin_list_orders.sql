create index cms_entries_edited on cms_entries (tenant_id, collection, updated_at, id) where hidden = 0 and trashed_at is null;
create index cms_entries_published on cms_entries (tenant_id, collection, (coalesce(published_at, created_at)), id) where hidden = 0 and trashed_at is null;
