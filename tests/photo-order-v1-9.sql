-- Run after docs/photo-order-v1-9.sql with Supabase execute_sql.
-- Uses only synthetic posts/session inside this transaction. No real credential
-- is read or printed; no approval RPC, publisher, scheduler or network call runs.
-- Success and failure both leave the caller responsible for a rollback.
begin;
do $tests$
declare
  test_id text := '_photo_order_test_'||replace(gen_random_uuid()::text,'-','');
  token text := 'wgq1.'||replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  v social.posts; baseline jsonb; saved jsonb; result jsonb; reordered jsonb; next_order jsonb;
  altered jsonb; failure text; rejected boolean; frozen_status text;
  photos jsonb := '[
    {"path":"test/order/a.jpg","source_id":"a.jpg","source_sha256":"original-a","sha256":"render-a","w":1080,"h":1080,"crop":{"x":0,"y":0,"w":4000,"h":2000},"fit":"contain","edit_tier":"darkroom"},
    {"path":"test/order/b.jpg","source_id":"b.jpg","source_sha256":"original-b","sha256":"render-b","w":1080,"h":1080,"crop":{"x":0,"y":0,"w":2000,"h":3000},"fit":"contain","edit_tier":"cleanup"},
    {"path":"test/order/c.jpg","source_id":"c.jpg","source_sha256":"original-c","sha256":"render-c","w":1080,"h":1080,"crop":{"x":0,"y":0,"w":3000,"h":3000},"fit":"contain","edit_tier":"manual","manual":true}
  ]';
  story jsonb := '{"path":"test/order/story.jpg","source_id":"story.jpg","source_sha256":"original-story","w":1080,"h":1920}';
begin
  insert into wg_queue_private.sessions(token_hash,revoke_hash,attempt_id,expires_at)
    values(sha256(convert_to(token,'UTF8')),sha256(convert_to(gen_random_uuid()::text,'UTF8')),
           gen_random_uuid(),statement_timestamp()+interval '2 minutes');
  insert into social.posts(id,kind,status,line_order,caption_final,caption_author,
                           media,story_media,source_ids,tags,facts)
    values(test_id,'car','pending',-1,'Synthetic order verification','john',
           photos,story,array['a.jpg','b.jpg','c.jpg'],
           '{"user_tags":[{"username":"synthetic_person","x":0.3,"y":0.4}],"collaborators":[],"location_id":null}',
           '{"note":"Synthetic regression fixture"}')
    returning * into v;
  baseline:=to_jsonb(v);
  reordered:=jsonb_build_array(photos->2,photos->0,photos->1);
  next_order:=jsonb_build_array(photos->1,photos->2,photos->0);

  -- The same order is a true no-op, including at revision zero.
  result:=public.social_post_media_reviewed(
    p_key=>token,p_id=>test_id,p_expected_media=>photos,p_expected_story=>story,
    p_expected_revision=>0,p_media=>photos,p_story=>null,p_clear_story=>false);
  if result-'ok' is distinct from baseline or result->>'ok' is distinct from 'true' then
    raise exception 'revision-zero no-op changed the post';
  end if;

  -- First exact permutation: revision zero becomes curated revision one.
  result:=public.social_post_media_reviewed(
    p_key=>token,p_id=>test_id,p_expected_media=>photos,p_expected_story=>story,
    p_expected_revision=>0,p_media=>reordered,p_story=>null,p_clear_story=>false);
  if result->>'ok' is distinct from 'true' or result->'media' is distinct from reordered
      or result->>'attachment_edit_revision' is distinct from '1'
      or result->>'attachment_edit_at' is null then
    raise exception 'first reorder did not produce a verified curated revision one';
  end if;
  if (result-array['ok','media','attachment_edit_revision','attachment_edit_at','updated_at'])
      is distinct from (baseline-array['media','attachment_edit_revision','attachment_edit_at','updated_at']) then
    raise exception 'reorder changed the Story, ledger, caption, tags, status or other post metadata';
  end if;
  saved:=result;

  -- Any attempt using the old snapshot must fail, even if the assets still exist.
  rejected:=false;
  begin
    perform public.social_post_media_reviewed(
      p_key=>token,p_id=>test_id,p_expected_media=>photos,p_expected_story=>story,
      p_expected_revision=>0,p_media=>next_order,p_story=>null,p_clear_story=>false);
  exception when raise_exception then
    get stacked diagnostics failure=MESSAGE_TEXT;
    if failure<>'post_changed' then raise; end if;
    rejected:=true;
  end;
  if not rejected then raise exception 'stale original snapshot was accepted'; end if;

  -- No-op after curation keeps revision/timestamps unchanged as well.
  result:=public.social_post_media_reviewed(
    p_key=>token,p_id=>test_id,p_expected_media=>reordered,p_expected_story=>story,
    p_expected_revision=>1,p_media=>reordered,p_story=>null,p_clear_story=>false);
  if result is distinct from saved then raise exception 'curated no-op changed the post'; end if;

  -- The next reorder uses the new snapshot and advances exactly once.
  result:=public.social_post_media_reviewed(
    p_key=>token,p_id=>test_id,p_expected_media=>reordered,p_expected_story=>story,
    p_expected_revision=>1,p_media=>next_order,p_story=>null,p_clear_story=>false);
  if result->>'attachment_edit_revision' is distinct from '2'
      or result->'media' is distinct from next_order
      or result->'story_media' is distinct from story
      or result->'source_ids' is distinct from baseline->'source_ids'
      or (result->>'attachment_edit_at')::timestamptz < (saved->>'attachment_edit_at')::timestamptz then
    raise exception 'subsequent reorder did not preserve metadata and advance one revision';
  end if;
  saved:=result;

  -- The Story is part of optimistic concurrency even though reorder never moves it.
  rejected:=false;
  begin
    perform public.social_post_media_reviewed(
      p_key=>token,p_id=>test_id,p_expected_media=>next_order,
      p_expected_story=>'{"path":"test/order/stale-story.jpg","source_id":"stale.jpg"}',
      p_expected_revision=>2,p_media=>photos,p_story=>null,p_clear_story=>false);
  exception when raise_exception then
    get stacked diagnostics failure=MESSAGE_TEXT;
    if failure<>'post_changed' then raise; end if;
    rejected:=true;
  end;
  if not rejected then raise exception 'stale Story snapshot was accepted'; end if;

  -- Reordering cannot weaken the duplicate guard or discard media metadata.
  rejected:=false;
  begin
    perform public.social_post_media_reviewed(
      p_key=>token,p_id=>test_id,p_expected_media=>next_order,p_expected_story=>story,
      p_expected_revision=>2,p_media=>jsonb_build_array(photos->0,photos->0,photos->2),
      p_story=>null,p_clear_story=>false);
  exception when check_violation then
    get stacked diagnostics failure=MESSAGE_TEXT;
    if failure<>'duplicate_post_media' then raise; end if;
    rejected:=true;
  end;
  if not rejected then raise exception 'duplicate media was accepted'; end if;
  select to_jsonb(p)||'{"ok":true}'::jsonb into result from social.posts p where p.id=test_id;
  if result is distinct from saved then raise exception 'a rejected save changed the post'; end if;

  -- Non-permutation rendering retains the previous revision-zero behavior.
  insert into social.posts(id,kind,status,line_order,media,story_media,source_ids)
    values(test_id||'_render','car','pending',-1,photos,story,array['a.jpg','b.jpg','c.jpg']);
  altered:=jsonb_set(photos,'{0,path}','"test/order/a-new-render.jpg"');
  result:=public.social_post_media_reviewed(
    p_key=>token,p_id=>test_id||'_render',p_expected_media=>photos,p_expected_story=>story,
    p_expected_revision=>0,p_media=>altered,p_story=>null,p_clear_story=>false);
  if result->>'attachment_edit_revision' is distinct from '0'
      or result->'attachment_edit_at' is distinct from 'null'::jsonb
      or result->'media' is distinct from altered then
    raise exception 'non-reorder rendering behavior changed';
  end if;

  -- The normal owner reorder contract is pending-only, with no approval privilege.
  foreach frozen_status in array array['approved','publishing','published','failed','killed'] loop
    insert into social.posts(id,kind,status,line_order,media,story_media)
      values(test_id||'_'||frozen_status,'car',frozen_status,-1,photos,story);
    rejected:=false;
    begin
      perform public.social_post_media_reviewed(
        p_key=>token,p_id=>test_id||'_'||frozen_status,p_expected_media=>photos,p_expected_story=>story,
        p_expected_revision=>0,p_media=>reordered,p_story=>null,p_clear_story=>false);
    exception when raise_exception then
      get stacked diagnostics failure=MESSAGE_TEXT;
      if failure<>'pending_only' then raise; end if;
      rejected:=true;
    end;
    if not rejected then raise exception 'nonpending % post accepted reordering',frozen_status; end if;
  end loop;
end
$tests$;
select 'Photo-order RPC regression passed: first/subsequent revisions, stale snapshots, full metadata/Story preservation, no-op behavior, duplicates and nonpending rejection. All fixture changes will roll back.' as result;
rollback;
