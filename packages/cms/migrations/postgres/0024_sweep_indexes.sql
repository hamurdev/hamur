create index cms_entries_unannounced on cms_entries (tenant_id) where announced_version < version;
create index cms_entries_ending on cms_entries (unpublish_at) where unpublish_at is not null;
create index cms_media_listed on cms_media (tenant_id, created_at, id) where status = 'ready' and trashed_at is null;
