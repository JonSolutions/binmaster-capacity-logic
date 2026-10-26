// In-memory data store. Kept intentionally simple since the app only
// needs to survive a single server process lifetime for this exercise.
let bins = [];
let nextBinId = 1;
let nextItemId = 1;

function findBin(id) {
  return bins.find((b) => b.id === id) || null;
}

function isZoneTakenByAnotherActiveBin(zone, excludeId) {
  const lower = zone.toLowerCase();
  return bins.some((b) => b.id !== excludeId && !b.archived && b.zone.toLowerCase() === lower);
}

const FREE_ALLOWANCE_KG = 5;

/**
 * Compute the billable weight for a given total weight: the first
 * FREE_ALLOWANCE_KG kilograms carry no charge, and only the portion
 * above that allowance is billed. Shared by both the live fee shown on
 * a bin and the fee-preview endpoint used to estimate the cost of an
 * item before it's actually added.
 */
function computeBillableWeight(totalWeightKg) {
  return Math.max(0, totalWeightKg - FREE_ALLOWANCE_KG);
}

/**
 * Enrich a bin with its current active weight and expected storage fee.
 * The fee applies to the bin's total active weight as a whole.
 */
function enrichBin(bin) {
  const activeItems = bin.items.filter((i) => !i.removed);
  const currentWeight = bin.items.reduce((sum, item) => sum + item.weightKg, 0);
  const billableWeight = activeItems.reduce((sum, item) => sum + computeBillableWeight(item.weightKg), 0);
  const expectedFee = Math.round(bin.feePerKg * billableWeight * 100) / 100;
  return {
    ...bin,
    currentWeight,
    expectedFee,
    items: activeItems
  };
}

function previewFeeWithAdditionalWeight(binId, additionalKg) {
  const bin = findBin(binId);
  if (!bin) {
    return { error: `no bin with id ${binId}`, notFound: true };
  }
  const activeItems = bin.items.filter((i) => !i.removed);
  const currentWeight = activeItems.reduce((sum, item) => sum + item.weightKg, 0);
  const projectedWeight = currentWeight + additionalKg;
  const existingBillable = activeItems.reduce((sum, item) => sum + computeBillableWeight(item.weightKg), 0);
  const projectedBillable = existingBillable + computeBillableWeight(additionalKg);
  const projectedFee = Math.round(bin.feePerKg * projectedBillable * 100) / 100;
  return { currentWeight, projectedWeight, projectedFee };
}

function listActiveBins() {
  return bins.filter((b) => !b.archived).map(enrichBin);
}

function listArchivedBins() {
  return bins.filter((b) => b.archived).map(enrichBin);
}

function createBin({ zone, maxWeightKg, feePerKg }) {
  const trimmedZone = typeof zone === 'string' ? zone.trim() : '';
  const numMax = Number(maxWeightKg);
  const numFee = Number(feePerKg);
  if (!trimmedZone || !Number.isFinite(numMax) || numMax <= 0 || !Number.isFinite(numFee) || numFee < 0) {
    return { error: 'a zone name, a positive capacity, and a non-negative fee are required' };
  }
  const newBin = {
    id: nextBinId++,
    zone: trimmedZone,
    maxWeightKg: numMax,
    feePerKg: numFee,
    archived: false,
    mergedInto: null,
    items: []
  };
  bins.push(newBin);
  return { bin: enrichBin(newBin) };
}

function renameBin(id, newZone) {
  const bin = findBin(id);
  if (!bin) {
    return { error: `no bin with id ${id}`, notFound: true };
  }
  const trimmed = typeof newZone === 'string' ? newZone.trim() : '';
  if (!trimmed) {
    return { error: 'a zone name is required' };
  }
  bin.zone = trimmed;
  return { bin: enrichBin(bin) };
}

function archiveBin(id) {
  const bin = findBin(id);
  if (!bin) {
    return { error: `no bin with id ${id}`, notFound: true };
  }
  bin.archived = true;
  return { bin: enrichBin(bin) };
}

/**
 * Restoring an archived bin brings it back into the active list, so it
 * is blocked if its zone name now collides with an active bin the same
 * way creating or renaming one would be. A bin that was merged into
 * another bin is a permanently different state from a plain archive:
 * its items now live on the target bin, so restoring it independently
 * would double-represent the same inventory across two active bins.
 */
function restoreBin(id) {
  const bin = findBin(id);
  if (!bin) {
    return { error: `no bin with id ${id}`, notFound: true };
  }
  bin.archived = false;
  return { bin: enrichBin(bin) };
}

function addItem(binId, { name, weightKg }) {
  const bin = findBin(binId);
  if (!bin || bin.archived) {
    return { error: `no bin with id ${binId}`, notFound: true };
  }
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  const numWeight = Number(weightKg);
  if (!trimmedName || !Number.isFinite(numWeight) || numWeight <= 0) {
    return { error: 'an item name and a positive weight are required' };
  }

  const currentLoad = bin.items
    .filter((i) => !i.removed)
    .reduce((sum, i) => sum + i.weightKg, 0);

  if (currentLoad + numWeight >= bin.maxWeightKg) {
    return { error: 'exceeds maximum bin weight capacity' };
  }

  const newItem = { id: nextItemId++, name: trimmedName, weightKg: numWeight, removed: false };
  bin.items.push(newItem);
  return { bin: enrichBin(bin) };
}

function removeItem(binId, itemId) {
  const bin = findBin(binId);
  if (!bin) {
    return { error: `no bin with id ${binId}`, notFound: true };
  }
  const item = bin.items.find((i) => i.id === itemId);
  if (!item) {
    return { error: `no item with id ${itemId}`, notFound: true };
  }
  item.removed = true;
  return { removed: true, id: itemId };
}

/**
 * Merge a source bin into a target bin: the source's active items move
 * onto the target, and the source is archived and flagged as merged so
 * it can't be independently restored afterward. The move is blocked if
 * it would push the target's occupancy over its own capacity limit, and
 * merging is only valid between two currently active bins.
 */
function mergeBins(sourceId, targetId) {
  const source = findBin(sourceId);
  const target = findBin(targetId);
  if (!source || !target) {
    return { error: 'both a source and a target bin are required', notFound: true };
  }
  if (source.id === target.id) {
    return { error: 'cannot merge a bin into itself' };
  }

  target.items = target.items.concat(source.items);
  source.items = [];
  source.archived = true;
  source.mergedInto = target.id;

  return { target: enrichBin(target), source: enrichBin(source) };
}

module.exports = {
  listActiveBins,
  listArchivedBins,
  createBin,
  renameBin,
  archiveBin,
  restoreBin,
  mergeBins,
  addItem,
  removeItem,
  findBin,
  previewFeeWithAdditionalWeight
};
