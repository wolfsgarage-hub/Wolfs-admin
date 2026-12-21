-- Run AFTER applying social-media-policy.sql, BEFORE repairing legacy drafts.
-- All table writes are rolled back. No RPC, scheduler or network request is made.
begin;
do $tests$
declare
  test_id text := '_media_policy_test_'||replace(gen_random_uuid()::text,'-','');
  code text; report jsonb; row_count_before bigint; row_count_after bigint; legacy social.posts;
  feed jsonb := '[{"path":"test/a.jpg","source_id":"a.jpg"},{"path":"test/b.jpg","source_id":"b.jpg"}]';
  failed boolean;
begin
  select count(*) into row_count_before from social.posts;
  -- Different crops of one source are duplicates.
  report:=social.media_policy_report('{"media":[{"path":"feed.jpg","source_id":"a.jpg"}],"story_media":{"path":"story.jpg","source_id":"a.jpg"}}');
  if report->>'code' is distinct from 'duplicate_post_media' then raise exception 'same source test failed'; end if;
  -- Distinct source images remain valid.
  report:=social.media_policy_report('{"media":[{"path":"feed.jpg","source_id":"a.jpg"}],"story_media":{"path":"story.jpg","source_id":"b.jpg"}}');
  if report->>'ok' is distinct from 'true' then raise exception 'distinct sources test failed'; end if;
  -- Original hash catches renamed originals independently of source_id.
  report:=social.media_policy_report('{"media":[{"path":"a.jpg","source_id":"a.jpg","source_sha256":"ABC"},{"path":"b.jpg","source_id":"b.jpg","source_sha256":"abc"}]}');
  if report->>'code' is distinct from 'duplicate_post_media' then raise exception 'original hash test failed'; end if;
  -- Render hash catches exact duplicate files without provenance.
  report:=social.media_policy_report('{"media":[{"path":"a.jpg","sha256":"ABC"},{"path":"b.jpg","sha256":"abc"}]}');
  if report->>'code' is distinct from 'duplicate_post_media' then raise exception 'render hash test failed'; end if;
  -- Signed URLs and render URLs are the same Storage object.
  report:=social.media_policy_report('{"media":[{"path":"posts/test/a.jpg"},{"path":"https://pcqoivjzcokgdtlvoona.supabase.co/storage/v1/object/sign/social-media/posts/test/a.jpg?token=not-a-real-token"}]}');
  if report->>'code' is distinct from 'duplicate_post_media' then raise exception 'signed path test failed'; end if;
  if social.media_policy_path('https://pcqoivjzcokgdtlvoona.supabase.co/storage/v1/render/image/public/social-media/posts/test/a.jpg?width=500')
      is distinct from 'posts/test/a.jpg' then raise exception 'render path test failed'; end if;
  -- Distinct external hosts and case-sensitive object/source names are preserved.
  report:=social.media_policy_report('{"media":[{"path":"https://a.example/photo.jpg","source_id":"A.jpg"},{"path":"https://b.example/photo.jpg","source_id":"a.jpg"}]}');
  if report->>'ok' is distinct from 'true' then raise exception 'distinct paths test failed'; end if;
  -- Known untouched legacy Story is the first feed photo.
  report:=social.media_policy_report('{"id":"legacy","created_by":"builder","attachment_edit_revision":0,"media":[{"path":"feed.jpg","source_id":"a.jpg"}],"story_media":{"path":"posts/legacy/story.jpg"}}');
  if report->>'code' is distinct from 'duplicate_post_media' then raise exception 'legacy provenance test failed'; end if;
  -- Once media is edited, do not guess a Story source from the new first slide.
  report:=social.media_policy_report('{"id":"legacy","created_by":"builder","attachment_edit_revision":1,"media":[{"path":"feed.jpg","source_id":"b.jpg"}],"story_media":{"path":"posts/legacy/story.jpg"}}');
  if report->>'code' is distinct from 'media_source_required' then raise exception 'edited legacy test failed'; end if;
  -- Explicit original hashes take priority over the old path convention.
  report:=social.media_policy_report('{"id":"legacy","created_by":"builder","attachment_edit_revision":0,"media":[{"path":"feed.jpg","source_id":"a.jpg","source_sha256":"aa"}],"story_media":{"path":"posts/legacy/story.jpg","source_sha256":"bb"}}');
  if report->>'ok' is distinct from 'true' then raise exception 'explicit legacy hash test failed'; end if;
  -- Unknown Story cannot be assumed distinct just because its render path differs.
  report:=social.media_policy_report('{"media":[{"path":"a.jpg","source_id":"a.jpg"}],"story_media":{"path":"unknown-story.jpg"}}');
  if report->>'code' is distinct from 'media_source_required' then raise exception 'unknown story test failed'; end if;
  -- Different feed paths/render hashes do not prove different original pictures.
  report:=social.media_policy_report('{"media":[{"path":"crop-a.jpg","sha256":"aa"},{"path":"crop-b.jpg","sha256":"bb"}]}');
  if report->>'code' is distinct from 'media_source_required' then raise exception 'unknown feed sources test failed'; end if;
  -- One photo still works without unnecessary provenance requirements.
  report:=social.media_policy_report('{"media":[{"path":"single.jpg"}]}');
  if report->>'ok' is distinct from 'true' then raise exception 'single unknown photo test failed'; end if;
  -- A standalone Story and a Reel cover (not an attachment) remain supported.
  report:=social.media_policy_report('{"kind":"weekend_story","media":[],"story_media":{"path":"weekend.jpg"}}');
  if report->>'ok' is distinct from 'true' then raise exception 'standalone story test failed'; end if;
  report:=social.media_policy_report('{"kind":"reel","media":[{"path":"reel.mp4","source_id":"reel.mp4","cover_path":"cover.jpg"}]}');
  if report->>'ok' is distinct from 'true' then raise exception 'reel test failed'; end if;
  -- Duplicate inserts fail, with no row created.
  failed:=false;
  begin
    insert into social.posts(id,kind,line_order,media,story_media)
      values(test_id,'car',-1,'[{"path":"a.jpg","source_id":"a.jpg"}]','{"path":"b.jpg","source_id":"a.jpg"}');
  exception when check_violation then
    get stacked diagnostics code=MESSAGE_TEXT;
    if code<>'duplicate_post_media' then raise; end if;
    failed:=true;
  end;
  if not failed then raise exception 'duplicate insert was accepted'; end if;
  -- Every update route goes through the same guard.
  insert into social.posts(id,kind,line_order,media) values(test_id,'car',-1,feed);
  failed:=false;
  begin
    update social.posts set story_media='{"path":"story.jpg","source_id":"a.jpg"}' where id=test_id;
  exception when check_violation then
    get stacked diagnostics code=MESSAGE_TEXT;
    if code<>'duplicate_post_media' then raise; end if;
    failed:=true;
  end;
  if not failed then raise exception 'duplicate update was accepted'; end if;
  failed:=false;
  begin
    update social.posts set story_media='{"path":"unknown.jpg"}' where id=test_id;
  exception when check_violation then
    get stacked diagnostics code=MESSAGE_TEXT;
    if code<>'media_source_required' then raise; end if;
    failed:=true;
  end;
  if not failed then raise exception 'unverified story update was accepted'; end if;
  update social.posts set story_media='{"path":"story.jpg","source_id":"c.jpg"}' where id=test_id;
  update social.posts set status='approved' where id=test_id;
  update social.posts set status='pending',story_media=null where id=test_id;
  -- Existing revision fence remains active and a curated draft still needs reviewed approval.
  update social.posts set attachment_edit_revision=1 where id=test_id;
  failed:=false;
  begin
    update social.posts set media=media-1 where id=test_id;
  exception when raise_exception then
    get stacked diagnostics code=MESSAGE_TEXT;
    if code<>'post_changed' then raise; end if;
    failed:=true;
  end;
  if not failed then raise exception 'revision fence was bypassed'; end if;
  failed:=false;
  begin
    update social.posts set status='approved' where id=test_id;
  exception when raise_exception then
    get stacked diagnostics code=MESSAGE_TEXT;
    if code<>'review_required' then raise; end if;
    failed:=true;
  end;
  if not failed then raise exception 'curated approval fence was bypassed'; end if;
  -- Removing an attachment from an existing bad draft must remain possible.
  -- These updates are deliberately inside a subtransaction that always rolls back.
  select p.* into legacy from social.posts p
    where p.status='pending' and jsonb_array_length(p.media)>1
      and (social.media_policy_report(to_jsonb(p))->>'ok')::boolean=false
    order by p.id limit 1 for update;
  if found then
    begin
      update social.posts set caption_final=caption_final where id=legacy.id;
      update social.posts set media=media-1,attachment_edit_revision=attachment_edit_revision+1 where id=legacy.id;
      failed:=false;
      begin
        update social.posts set status='approved' where id=legacy.id;
      exception when check_violation then
        get stacked diagnostics code=MESSAGE_TEXT;
        if code not in ('duplicate_post_media','media_source_required') then raise; end if;
        failed:=true;
      end;
      if not failed then raise exception 'invalid legacy approval was accepted'; end if;
      raise exception using errcode='ZX001',message='rollback_legacy_fixture';
    exception when sqlstate 'ZX001' then null;
    end;
  end if;
  delete from social.posts where id=test_id;
  select count(*) into row_count_after from social.posts;
  if row_count_before<>row_count_after then raise exception 'fixture row count changed'; end if;
end;
$tests$;
select 'Media policy logic, insert/update guards, safe removal, and existing revision/approval fences passed. Transaction will roll back.' as result;
rollback;
