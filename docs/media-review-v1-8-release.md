# Social Queue v1.8.0 — one original photo per post

The queue previously attached a Story crop of the first feed photo. The review
dialog showed both attachments as separate pictures, and the generator recreated
the extra Story during normal builds. The same source must now appear only once
across all attachments belonging to a post.

## Behavior

- Compare original source IDs and original-file fingerprints, as well as rendered
  fingerprints and canonical Storage paths. Different crops of one source are
  duplicates even when their output filenames and hashes differ.
- Require comparable original identity for every pair in a multiple-attachment
  post. Unknown identity blocks approval without calling it a confirmed repeat.
- Keep every attached image visible in review so it can be removed deliberately.
  Duplicate and unknown-source warnings disable confirmation and approval; the
  removal and caption controls remain available.
- Restore only an explicitly removed, still-current, independently sourced Story.
  Never manufacture a `story.jpg` attachment from a feed-image path convention.
- Give uploaded replacements their own actual dimensions and original-file
  fingerprint. Never copy the replaced photo's source ID, crop or fingerprint.
- Keep full-image `object-fit: contain` review presentation and the existing
  caption save, optimistic concurrency and reviewed-approval safeguards.

## Database protection and cleanup

The private `social.guard_unique_post_media` trigger validates every insert,
attachment edit and transition toward approval/publication. This also protects
against stale clients and other writers. It permits strict removal-only edits
from legacy invalid drafts. Apply and test with the SQL files in this release.

On December 21, 2026, 13 verified duplicate Story attachments were removed from
pending photo posts using exact attachment/revision snapshots. Each correction
was recorded in `social.runs` with its prior attachments and revision. Original
Storage files were retained. The 14 active posts, including the single Reel,
were all pending and valid after cleanup. No publishing settings were changed.

The local `wolfs-ops` generation pipeline is maintained separately: its companion
fix stops automatic same-source Stories and fits complete source photos inside
the output frame. Do not reinstate the former first-photo Story convention.

## Verification

- 36 JavaScript tests pass across queue logic and the new source-identity policy.
- Inline JavaScript and modified script syntax checks pass.
- PostgreSQL tests pass in a transaction that rolls back: duplicate insert/update
  rejection, distinct originals, original/render hashes, signed/transformed URLs,
  legacy provenance, unknown originals, safe removal, and existing revision and
  reviewed-approval safeguards.
- Browser regression scripts cover duplicate review, unique images, removal,
  missing policy and approval guards. Their local Chromium runtime is unavailable;
  execute them in a configured browser test environment.

The live deployment and browser verification are recorded in the delivery report.
