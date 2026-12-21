# Social Queue media policy

## Deploy and verify

1. Read the current public RPCs and triggers before applying; this patch leaves them unchanged.
2. Apply `docs/social-media-policy.sql` through Supabase `apply_migration`, name `social_media_unique_photos_v1`.
3. Run `tests/social-media-policy.sql` through `execute_sql`. The test uses a synthetic row plus a transaction-scoped legacy removal and ends with `ROLLBACK`; it invokes no publishing RPC or external request.
4. Repair existing pending drafts using their current attachment snapshots and increment `attachment_edit_revision`. Preserve caption, order, status, approval and publishing settings. Retain the private pre-change backup outside this public repository.
5. Verify all active rows with `social.media_policy_report(to_jsonb(p))`, and run project issues checks.

The policy independently compares original source IDs, original image hashes, rendered hashes and normalized object paths. Every pair in a multi-attachment post needs a comparable original identity to establish that the pictures are different. A single photo, Reel or standalone Story remains valid without this additional requirement. The known legacy builder Story convention is inferred only for an untouched builder draft with no supplied Story origin.

The trigger applies to every insert and to changes in attachments or transitions to approval, publishing or published. Caption-only edits remain possible. Removal-only edits to an invalid pending/failed draft remain possible even while another issue still needs fixing. The existing optimistic concurrency and curated approval triggers remain in place.

## Rollback code only

If the guard causes an unexpected regression, roll back the guard without restoring any removed duplicate attachments. The repair backup is for audit and deliberate recovery; automatically restoring it would reintroduce the reported problem.

Apply the following as a separate migration:

```sql
drop trigger if exists guard_unique_post_media on social.posts;
drop function if exists social.guard_unique_post_media();
drop function if exists social.media_policy_report(jsonb);
drop function if exists social.media_policy_identity(jsonb);
drop function if exists social.media_policy_path(text);
```

These functions are private, pure identity helpers apart from the row-validation trigger. They add no new public RPC, keys, grants to unauthenticated users, jobs, network calls or publication actions.
