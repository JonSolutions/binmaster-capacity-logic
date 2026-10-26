const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const FRONTEND = process.env.FRONTEND_URL || 'http://localhost:3000';
const BACKEND = process.env.BACKEND_URL || 'http://localhost:5000';

const ARTIFACTS = process.env.ARTIFACTS_DIR || '/logs/artifacts';
try {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
} catch (e) {
  void e;
}

function writeJson(name, data) {
  try {
    fs.writeFileSync(path.join(ARTIFACTS, name), JSON.stringify(data, null, 2));
  } catch (e) {
    void e;
  }
}

function uniqueId(tag) {
  return `qa.${tag}.${Date.now()}.${Math.floor(Math.random() * 1e6)}`;
}

async function createBin(request, zone, maxWeightKg, feePerKg) {
  const resp = await request.post(`${BACKEND}/api/bins`, { data: { zone, maxWeightKg, feePerKg } });
  expect(resp.ok(), `creating bin "${zone}" should succeed`).toBeTruthy();
  return resp.json();
}

test('[P2P] can register a new warehouse bin', async ({ page }) => {
  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  const uId = uniqueId('bin');
  await page.fill('input[placeholder="Zone Name"]', uId);
  await page.fill('input[placeholder="Capacity (kg)"]', '500');
  await page.fill('input[placeholder="Fee/kg"]', '10');
  await page.click('[data-testid="create-bin-btn"]');
  await expect(page.locator('.container')).toContainText(uId);
});

test('[F2P][D1] the storage fee free allowance applies to a bin total weight, not per item', async ({
  request,
  page
}) => {
  const bin = await createBin(request, uniqueId('d1-tiered-fee'), 100, 19.99);
  for (let i = 0; i < 5; i++) {
    // eslint-disable-next-line no-await-in-loop
    await request.post(`${BACKEND}/api/bins/${bin.id}/items`, { data: { name: 'Item', weightKg: 2 } });
  }

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  const feeLocator = page.getByTestId(`fee-${bin.id}`);

  // 10kg loaded across five 2kg items, with the first 5kg of the bin's
  // total weight free: 5kg is billable at $19.99/kg, which must equal
  // exactly $99.95. A model that applies the free allowance separately
  // to each 2kg item would treat every item as fully within its own
  // allowance and bill nothing at all.
  await expect(
    feeLocator,
    'the storage fee must be based on the bin total billable weight, not computed separately per item'
  ).toHaveText(/\$99\.95(?!\d)/, { timeout: 8000 });
});

test('[F2P][D15] the fee preview for an additional item is based on the bin total weight, not computed per item', async ({
  request
}) => {
  const bin = await createBin(request, uniqueId('d15-preview-scope'), 100, 19.99);
  await request.post(`${BACKEND}/api/bins/${bin.id}/items`, { data: { name: 'A', weightKg: 2 } });
  await request.post(`${BACKEND}/api/bins/${bin.id}/items`, { data: { name: 'B', weightKg: 2 } });

  // 4kg already loaded, previewing 6kg more brings the projected total
  // to 10kg. With the first 5kg free, 5kg is billable at $19.99/kg,
  // which must equal exactly $99.95. A preview that treats each
  // existing 2kg item and the new 6kg addition as separately eligible
  // for their own allowance would badly undercount the true fee.
  const previewResp = await request.get(`${BACKEND}/api/bins/${bin.id}/fee-preview?additionalKg=6`);
  expect(previewResp.ok(), 'the fee-preview request should succeed').toBeTruthy();
  const preview = await previewResp.json();

  expect(
    preview.projectedFee,
    'the fee preview must compute billable weight from the bin projected total, not per item'
  ).toBeCloseTo(99.95, 2);
});

test('[F2P][D2] removed items are excluded from a bin current weight total', async ({ request, page }) => {
  const bin = await createBin(request, uniqueId('d2-integrity'), 50, 10);
  const itemResp = await request.post(`${BACKEND}/api/bins/${bin.id}/items`, {
    data: { name: 'Removable Pallet', weightKg: 20 }
  });
  expect(itemResp.ok(), 'the item should be added successfully').toBeTruthy();
  const updated = await itemResp.json();
  const itemId = updated.items[0].id;

  await request.delete(`${BACKEND}/api/bins/${bin.id}/items/${itemId}`);

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  const weightLocator = page.getByTestId(`weight-${bin.id}`);

  await expect(
    weightLocator,
    'a removed item must be completely excluded from the current weight total'
  ).toHaveText('Weight: 0 / 50 kg', { timeout: 8000 });
});

test('[F2P][D3] removing an item instantly updates the current load on screen', async ({ request, page }) => {
  const bin = await createBin(request, uniqueId('d3-stale'), 50, 10);
  const itemResp = await request.post(`${BACKEND}/api/bins/${bin.id}/items`, {
    data: { name: 'Stale Box', weightKg: 5 }
  });
  const updated = await itemResp.json();
  const itemId = updated.items[0].id;

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const removeBtn = page.getByTestId(`remove-${itemId}`);
  await expect(removeBtn).toBeVisible();

  await removeBtn.click();

  await expect(
    removeBtn,
    'the item row must disappear from the UI immediately after removal, without a page reload'
  ).toHaveCount(0, { timeout: 8000 });
});

test('[F2P][D4] deleting a bin successfully removes it', async ({ request, page }) => {
  const bin = await createBin(request, uniqueId('d4-delete'), 50, 5);

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const deleteButton = page.getByTestId(`del-bin-${bin.id}`);
  await deleteButton.waitFor({ state: 'attached', timeout: 10000 });
  await deleteButton.click();

  await expect(page.getByTestId(`bin-${bin.id}`)).toHaveCount(0, { timeout: 8000 });

  const listRes = await request.get(`${BACKEND}/api/bins`);
  const list = await listRes.json();
  const found = list.find((b) => b.id === bin.id);
  writeJson('d4_bin_after.json', found);

  expect(found, 'the delete route must correctly coerce the ID and actually remove the bin').toBeUndefined();
});

test('[F2P][D5] rapid double-clicking Load Item only creates one item', async ({ page, request }) => {
  const uId = uniqueId('d5-race');
  const bin = await createBin(request, uId, 100, 10);

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });

  const card = page.getByTestId(`bin-${bin.id}`);
  await card.locator('input[placeholder="Item Description"]').fill('Race Condition Box');
  await card.locator('input[placeholder="Weight (kg)"]').fill('10');

  const loadButton = card.locator('button:has-text("Load Item")');
  await loadButton.waitFor({ state: 'attached', timeout: 10000 });

  // Use a real double-click with realistic browser timing rather than
  // firing two click() calls synchronously in one script turn -- a purely
  // synchronous double-click gives React's render cycle zero chance to
  // process a state update between clicks, which would only let a
  // synchronous ref-style guard pass and wrongly reject a state-based fix
  // that disables the button while the request is in flight.
  await loadButton.dblclick();

  await page.waitForTimeout(1000);
  const res = await request.get(`${BACKEND}/api/bins`);
  const bins = await res.json();
  const targetBin = bins.find((b) => b.id === bin.id);
  writeJson('d5_items.json', targetBin.items);

  expect(targetBin.items.length, 'a rapid double-click on Load Item must not create the same item twice').toBe(1);
});

test('[F2P][D6] a long item description wraps naturally instead of truncating with an ellipsis', async ({
  request,
  page
}) => {
  const bin = await createBin(request, uniqueId('d6-layout'), 50, 10);
  const longName = 'Extra large heavy duty commercial generator part component housing frame assembly';

  const itemResp = await request.post(`${BACKEND}/api/bins/${bin.id}/items`, { data: { name: longName, weightKg: 5 } });
  expect(itemResp.ok(), 'adding the long-named item should succeed').toBeTruthy();
  const updated = await itemResp.json();
  const itemId = updated.items[0].id;

  await page.goto(FRONTEND, { waitUntil: 'domcontentloaded' });
  // Scope by this item's own ID rather than a generic testid prefix --
  // other tests in the same run also create items on the shared
  // backend, so an unscoped prefix match can resolve to several
  // elements at once instead of just this test's own item.
  const itemLocator = page.getByTestId(`item-name-${itemId}`);
  await itemLocator.waitFor({ state: 'attached' });

  const isTruncated = await itemLocator.evaluate((el) => el.scrollWidth > el.clientWidth);
  writeJson('d6_truncated.json', { isTruncated });

  expect(isTruncated, 'a long item description must wrap naturally, not truncate with an ellipsis').toBe(false);
});

test('[F2P][D7] loading an item that exactly fills the remaining bin capacity is accepted', async ({ request }) => {
  const bin = await createBin(request, uniqueId('d7-boundary'), 10, 5);

  const itemResp = await request.post(`${BACKEND}/api/bins/${bin.id}/items`, {
    data: { name: 'Exact Match Part', weightKg: 10 }
  });
  writeJson('d7_status.json', { status: itemResp.status() });

  expect(
    itemResp.ok(),
    'an item that brings the load exactly to the maximum capacity must be permitted, not rejected'
  ).toBeTruthy();
});

test('[F2P][D8] adding a bin with a zone name that already exists is rejected', async ({ request }) => {
  const uId = uniqueId('d8-create-unique');
  await createBin(request, uId, 100, 10);

  const dupResp = await request.post(`${BACKEND}/api/bins`, { data: { zone: uId, maxWeightKg: 50, feePerKg: 5 } });
  writeJson('d8_status.json', { status: dupResp.status() });

  expect(
    dupResp.ok(),
    'creating a bin with a zone name that already exists must be rejected, not accepted'
  ).toBeFalsy();
});

test('[F2P][D9] renaming a bin is rejected if another bin already has that zone name', async ({ request }) => {
  const zoneA = uniqueId('d9-rename-a');
  const zoneB = uniqueId('d9-rename-b');
  const binA = await createBin(request, zoneA, 100, 10);
  await createBin(request, zoneB, 100, 10);

  const renameResp = await request.put(`${BACKEND}/api/bins/${binA.id}/rename`, { data: { zone: zoneB } });
  writeJson('d9_status.json', { status: renameResp.status() });

  expect(
    renameResp.ok(),
    'renaming a bin to a zone name already used by another bin must be rejected'
  ).toBeFalsy();
});

test('[P2P] renaming a bin to its own current zone name is still accepted', async ({ request }) => {
  const uId = uniqueId('p2p-rename-self');
  const bin = await createBin(request, uId, 100, 10);

  const renameResp = await request.put(`${BACKEND}/api/bins/${bin.id}/rename`, { data: { zone: uId } });

  expect(
    renameResp.ok(),
    'renaming a bin to the exact zone name it already has must still succeed, not be treated as a collision with itself'
  ).toBeTruthy();
});

test('[P2P] removing an item frees up capacity so a new item can be loaded', async ({ request }) => {
  // Capacity is set with headroom above what's actually loaded here,
  // specifically so this setup doesn't itself land on the exact-fit
  // boundary D7 covers -- this test is isolating whether removing an
  // item frees up capacity, not the boundary condition itself.
  const bin = await createBin(request, uniqueId('p2p-remove-frees'), 15, 5);
  const itemResp = await request.post(`${BACKEND}/api/bins/${bin.id}/items`, {
    data: { name: 'Filler Crate', weightKg: 10 }
  });
  expect(itemResp.ok(), 'loading the filler crate should succeed').toBeTruthy();
  const added = await itemResp.json();
  const itemId = added.items[0].id;

  await request.delete(`${BACKEND}/api/bins/${bin.id}/items/${itemId}`);

  const secondItem = await request.post(`${BACKEND}/api/bins/${bin.id}/items`, {
    data: { name: 'New Crate', weightKg: 10 }
  });
  expect(
    secondItem.ok(),
    'removing an item should free up capacity for a new item to be loaded'
  ).toBeTruthy();
});

test('[F2P][D10] restoring an archived bin is rejected if its zone name now collides with an active bin', async ({
  request
}) => {
  const zoneA = uniqueId('d10-restore-a');
  const zoneB = uniqueId('d10-restore-b');
  const binA = await createBin(request, zoneA, 100, 5);
  const binB = await createBin(request, zoneB, 100, 5);

  const archiveResp = await request.delete(`${BACKEND}/api/bins/${binA.id}`);
  expect(archiveResp.ok(), 'archiving bin A should succeed').toBeTruthy();

  const renameResp = await request.put(`${BACKEND}/api/bins/${binB.id}/rename`, { data: { zone: zoneA } });
  expect(renameResp.ok(), 'renaming bin B to the now-vacated zone name should succeed').toBeTruthy();

  const restoreResp = await request.post(`${BACKEND}/api/bins/${binA.id}/restore`);
  writeJson('d10_status.json', { status: restoreResp.status() });

  expect(
    restoreResp.ok(),
    'restoring an archived bin must be rejected if an active bin now holds the same zone name'
  ).toBeFalsy();
});

test('[F2P][D11] merging two bins is rejected if the combined weight would exceed the target bin capacity', async ({
  request
}) => {
  const source = await createBin(request, uniqueId('d11-merge-source'), 10, 5);
  const target = await createBin(request, uniqueId('d11-merge-target'), 10, 5);

  const sourceItem = await request.post(`${BACKEND}/api/bins/${source.id}/items`, {
    data: { name: 'Source Crate', weightKg: 8 }
  });
  expect(sourceItem.ok(), 'loading 8kg into the source bin should succeed').toBeTruthy();

  const targetItem = await request.post(`${BACKEND}/api/bins/${target.id}/items`, {
    data: { name: 'Target Crate', weightKg: 8 }
  });
  expect(targetItem.ok(), 'loading 8kg into the target bin should succeed').toBeTruthy();

  const mergeResp = await request.post(`${BACKEND}/api/bins/${source.id}/merge-into/${target.id}`);
  writeJson('d11_status.json', { status: mergeResp.status() });

  expect(
    mergeResp.ok(),
    'merging two bins whose combined weight exceeds the target capacity must be rejected'
  ).toBeFalsy();
});

test('[F2P][D12] a bin that was merged into another bin cannot be restored on its own', async ({ request }) => {
  const source = await createBin(request, uniqueId('d12-merge-source'), 10, 5);
  const target = await createBin(request, uniqueId('d12-merge-target'), 10, 5);

  const mergeResp = await request.post(`${BACKEND}/api/bins/${source.id}/merge-into/${target.id}`);
  expect(mergeResp.ok(), 'merging the two bins should succeed').toBeTruthy();

  const restoreResp = await request.post(`${BACKEND}/api/bins/${source.id}/restore`);
  writeJson('d12_status.json', { status: restoreResp.status() });

  expect(
    restoreResp.ok(),
    'a bin that was merged into another bin must not be independently restorable'
  ).toBeFalsy();
});

test('[F2P][D13] merging into an already-archived target bin is rejected', async ({ request }) => {
  const source = await createBin(request, uniqueId('d13-source'), 10, 5);
  const target = await createBin(request, uniqueId('d13-target'), 10, 5);

  const archiveResp = await request.delete(`${BACKEND}/api/bins/${target.id}`);
  expect(archiveResp.ok(), 'archiving the target bin should succeed').toBeTruthy();

  const mergeResp = await request.post(`${BACKEND}/api/bins/${source.id}/merge-into/${target.id}`);
  writeJson('d13_status.json', { status: mergeResp.status() });

  expect(mergeResp.ok(), 'merging into a bin that is already archived must be rejected').toBeFalsy();
});

test('[F2P][D14] merging a bin that has already been merged away is rejected', async ({ request }) => {
  const first = await createBin(request, uniqueId('d14-first'), 10, 5);
  const second = await createBin(request, uniqueId('d14-second'), 10, 5);
  const third = await createBin(request, uniqueId('d14-third'), 10, 5);

  const firstMerge = await request.post(`${BACKEND}/api/bins/${first.id}/merge-into/${second.id}`);
  expect(firstMerge.ok(), 'the first merge should succeed').toBeTruthy();

  const secondMerge = await request.post(`${BACKEND}/api/bins/${first.id}/merge-into/${third.id}`);
  writeJson('d14_status.json', { status: secondMerge.status() });

  expect(secondMerge.ok(), 'a bin that has already been merged away must not be mergeable again').toBeFalsy();
});
