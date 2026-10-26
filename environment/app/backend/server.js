const express = require('express');
const cors = require('cors');
const store = require('./store');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/bins', (req, res) => {
  res.json(store.listActiveBins());
});

app.get('/api/bins/archived', (req, res) => {
  res.json(store.listArchivedBins());
});

app.post('/api/bins', (req, res) => {
  const result = store.createBin(req.body);
  if (result.error) {
    return res.status(400).json({ error: result.error });
  }
  res.status(201).json(result.bin);
});

app.put('/api/bins/:id/rename', (req, res) => {
  const id = Number(req.params.id);
  const result = store.renameBin(id, req.body.zone);
  if (result.error) {
    return res.status(result.notFound ? 404 : 400).json({ error: result.error });
  }
  res.status(200).json(result.bin);
});

app.delete('/api/bins/:id', (req, res) => {
  const id = req.params.id;
  const result = store.archiveBin(id);
  if (result.error) {
    return res.status(404).json({ error: result.error });
  }
  res.status(200).json({ deleted: true, id });
});

app.post('/api/bins/:id/restore', (req, res) => {
  const id = Number(req.params.id);
  const result = store.restoreBin(id);
  if (result.error) {
    return res.status(result.notFound ? 404 : 400).json({ error: result.error });
  }
  res.status(200).json(result.bin);
});

app.post('/api/bins/:id/merge-into/:targetId', (req, res) => {
  const sourceId = Number(req.params.id);
  const targetId = Number(req.params.targetId);
  const result = store.mergeBins(sourceId, targetId);
  if (result.error) {
    return res.status(result.notFound ? 404 : 400).json({ error: result.error });
  }
  res.status(200).json(result);
});

app.get('/api/bins/:id/fee-preview', (req, res) => {
  const id = Number(req.params.id);
  const additionalKg = Number(req.query.additionalKg);
  if (!Number.isFinite(additionalKg) || additionalKg < 0) {
    return res.status(400).json({ error: 'a non-negative additionalKg query parameter is required' });
  }
  const result = store.previewFeeWithAdditionalWeight(id, additionalKg);
  if (result.error) {
    return res.status(404).json({ error: result.error });
  }
  res.status(200).json(result);
});

app.post('/api/bins/:id/items', (req, res) => {
  const id = Number(req.params.id);
  const result = store.addItem(id, req.body);
  if (result.error) {
    return res.status(result.notFound ? 404 : 400).json({ error: result.error });
  }
  res.status(201).json(result.bin);
});

app.delete('/api/bins/:bId/items/:iId', (req, res) => {
  const bId = Number(req.params.bId);
  const iId = Number(req.params.iId);
  const result = store.removeItem(bId, iId);
  if (result.error) {
    return res.status(404).json({ error: result.error });
  }
  res.status(200).json(result);
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`BinMaster backend listening on port ${PORT}`);
});

module.exports = app;
