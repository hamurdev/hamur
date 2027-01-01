create index cms_entries_unannounced on cms_entries (tenant_id) where announced_version < version;
create index cms_entries_ending on cms_entries (unpublish_at) where unpublish_at is not null;
