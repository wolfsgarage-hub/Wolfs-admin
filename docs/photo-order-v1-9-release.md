# Social Queue 1.9.0 — choose photo order

Owners can choose the order of the existing photos in a pending post, including which photo appears first as the cover. Open PHOTO ORDER / Arrange photos to show numbered thumbnails and Move earlier, Move later, and Make first controls. Save photo order persists the complete arrangement; Reset order restores the last saved arrangement. Story attachments remain separate. The section starts collapsed on smaller or shorter screens so the caption stays visible; it stays expanded during changes and save recovery.

Order changes retain each complete media object, including source identity, file path, framing and edit metadata. Historical `source_ids` remains a source ledger. The save uses the existing reviewed-media RPC with an exact expected media array, Story and attachment revision, then verifies the saved state. A lost response can be checked or retried against the same target order. A newer attachment edit is never overwritten by an old reorder.

The database now marks the first genuine photo permutation as an owner edit (revision zero to one). The current renderer uses the media array order for owner-edited posts, so later image processing preserves the chosen arrangement. The publisher already preserves that array order.

Unsaved order changes block approval and other attachment writes. Changing or saving the order clears the photo-review confirmation. Unsaved caption text survives saving the order and closing the reviewer. Closing with an unsaved arrangement offers an explicit discard choice. Positional people tags remain on the first photo, with a warning if the cover changes.

## Scope

- Pending posts with at least two photos.
- Touch-friendly buttons and keyboard-accessible thumbnails.
- Existing duplicate-photo and reviewed-approval guards remain active.
- Reels, individual photos, approved posts and published posts do not expose reorder controls.
- Saving order does not approve, publish, change publishing settings, or change the order of posts in the queue.

## Verification

The release is checked with the actual page and reviewer code against isolated RPC/image fixtures, plus the live database RPC in a rollback-only transaction. No existing owner post is rearranged during release verification.

Commands:

```sh
node scripts/check-inline.mjs social-queue.html
node --check scripts/social-media-review-v1.js
node --test scripts/test-social-queue.mjs tests/social-media-policy.test.cjs tests/media-order.test.cjs tests/photo-order-integration.test.cjs
node tests/media-order.browser.cjs
```

Apply `docs/photo-order-v1-9.sql` through the database migration tool before releasing the client. It rejects an unexpected concurrent change to the reviewed-media function. Run `tests/photo-order-v1-9.sql` afterward; all synthetic sessions, posts and audit records roll back.

## Build report

```text
LIVE VERSION: 1.9.0
COMMIT: The release commit containing this file; parent 59011a6b79d4156db83d385134dd34df7c582742.
VERCEL DEPLOYMENT: Not applicable; the existing GitHub Pages host is retained.
BRANCH: main
FILES CHANGED: social-queue.html; scripts/social-media-review-v1.js; scripts/social-media-review-v1.css; scripts/test-social-queue.mjs; tests/media-order.test.cjs; tests/photo-order-integration.test.cjs; tests/media-order.browser.cjs; docs/photo-order-v1-9.sql; tests/photo-order-v1-9.sql; this release note.
FEATURES COMPLETED: Numbered photo selection; earlier/later/first moves; save/reset; cover update; verified retry; saved order survives later rendering.
TESTS PASSED: 51 Node logic checks; 21 actual Chrome159 browser checks; live RPC regression in a rolled-back transaction; inline/external JavaScript syntax checks.
BUGS FOUND: Initial reorder at revision0 could lose the selected order during rerender; expanded order controls hid the initial caption on short viewports.
BUGS FIXED: First genuine reorder advances revision0 to1; responsive Photo order disclosure keeps the original photo and caption initially visible.
WHAT WAS PRESERVED: Complete media objects; separate Story; historical source ledger; captions/tags; duplicate protection; approval safeguards; publishing settings; existing owner photo orders.
NEEDS ANDROID TAP TESTING: Physical Android was not used; isolated Chrome touch/viewport checks passed at360x640,412x915,412x450 and other supported sizes. No live owner-post change was required for verification.
EXACT ANDROID TEST STEPS: Open a pending multi-photo post; tap Photo order; select a thumbnail; tap Move earlier/Move later/Make first; tap Save photo order; reopen to see the selected cover and order.
KNOWN LIMITS: Pending multi-photo posts only; Story remains separate; save is explicit; positional people tags stay on the first photo and must be reviewed if the cover changes.
```

Open the updated queue at https://wolfsgarage-hub.github.io/Wolfs-admin/social-queue.html?v=1.9.0.
