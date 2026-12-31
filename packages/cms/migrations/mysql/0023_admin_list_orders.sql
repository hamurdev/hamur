-- One statement, which MySQL applies whole or not at all.
alter table cms_entries
  add index cms_entries_published (tenant_id, collection, hidden, trashed_at, (coalesce(published_at, created_at)), id),
  add index cms_entries_recent (tenant_id, hidden, trashed_at, updated_at, id),
  add index cms_entries_scheduled (tenant_id, status, hidden, trashed_at, published_at, id),
  add index cms_entries_review (tenant_id, review, hidden, trashed_at, updated_at, id);
