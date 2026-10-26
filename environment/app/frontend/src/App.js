import React, { useCallback, useEffect, useState } from 'react';
import * as api from './api';
import './App.css';

function BinCard({ bin, itemForm, onFormChange, onDeleteBin, onRenameBin, onMergeBin, allBins, onAddItem, onRemoveItem, onPreviewFee }) {
  const [renameValue, setRenameValue] = useState(bin.zone);
  const [mergeTarget, setMergeTarget] = useState('');
  const [previewText, setPreviewText] = useState('');

  async function handleAddSubmit(e) {
    e.preventDefault();
    await onAddItem(bin.id);
    setPreviewText('');
  }

  async function handlePreview() {
    const weight = Number(itemForm.weight);
    if (!Number.isFinite(weight) || weight <= 0) return;
    const result = await onPreviewFee(bin.id, weight);
    if (result) {
      setPreviewText(`If added: ${result.projectedWeight}kg total, $${result.projectedFee.toFixed(2)} fee`);
    }
  }

  async function handleRenameSubmit(e) {
    e.preventDefault();
    await onRenameBin(bin.id, renameValue);
  }

  async function handleMergeSubmit(e) {
    e.preventDefault();
    if (!mergeTarget) return;
    await onMergeBin(bin.id, Number(mergeTarget));
    setMergeTarget('');
  }

  const mergeCandidates = allBins.filter((b) => b.id !== bin.id);

  return (
    <div className="bin-card" data-testid={`bin-${bin.id}`}>
      <div className="bin-header">
        <h2 style={{ margin: 0 }} data-testid={`zone-${bin.id}`}>
          {bin.zone}
        </h2>
        <button className="btn-small btn-danger" onClick={() => onDeleteBin(bin.id)} data-testid={`del-bin-${bin.id}`}>
          Delete Bin
        </button>
      </div>

      <form onSubmit={handleRenameSubmit} style={{ marginBottom: '15px' }}>
        <input
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          style={{ width: '180px' }}
          data-testid={`rename-input-${bin.id}`}
        />
        <button type="submit" className="btn-small" data-testid={`rename-btn-${bin.id}`}>
          Rename
        </button>
      </form>

      {mergeCandidates.length > 0 && (
        <form onSubmit={handleMergeSubmit} style={{ marginBottom: '15px', minWidth: 0 }}>
          <select
            value={mergeTarget}
            onChange={(e) => setMergeTarget(e.target.value)}
            style={{ maxWidth: '200px' }}
            data-testid={`merge-select-${bin.id}`}
          >
            <option value="">Merge into...</option>
            {mergeCandidates.map((b) => (
              <option key={b.id} value={b.id}>
                {b.zone.length > 30 ? `${b.zone.slice(0, 30)}…` : b.zone}
              </option>
            ))}
          </select>
          <button type="submit" className="btn-small" data-testid={`merge-btn-${bin.id}`}>
            Merge
          </button>
        </form>
      )}

      <div style={{ fontSize: '15px', color: '#4b5563', marginBottom: '20px' }}>
        <span data-testid={`weight-${bin.id}`} style={{ marginRight: '25px', fontWeight: '600' }}>
          Weight: {bin.currentWeight} / {bin.maxWeightKg} kg
        </span>
        <span data-testid={`fee-${bin.id}`}>Storage Fee: ${bin.expectedFee.toFixed(2)}</span>
      </div>

      <form
        onSubmit={handleAddSubmit}
        style={{ background: '#f3f4f6', padding: '15px', borderRadius: '6px', marginBottom: '20px' }}
      >
        <input
          value={itemForm.name || ''}
          onChange={(e) => onFormChange(bin.id, 'name', e.target.value)}
          placeholder="Item Description"
          required
          style={{ width: '200px' }}
        />
        <input
          value={itemForm.weight || ''}
          onChange={(e) => onFormChange(bin.id, 'weight', e.target.value)}
          type="number"
          step="0.1"
          placeholder="Weight (kg)"
          required
          style={{ width: '100px' }}
        />
        <button type="submit" data-testid={`add-item-btn-${bin.id}`}>
          Load Item
        </button>
        <button type="button" className="btn-small" onClick={handlePreview} data-testid={`preview-btn-${bin.id}`}>
          Preview Fee
        </button>
        {previewText && (
          <div style={{ fontSize: '13px', color: '#4b5563', marginTop: '8px' }} data-testid={`preview-text-${bin.id}`}>
            {previewText}
          </div>
        )}
      </form>

      <div>
        <h4 style={{ margin: '0 0 10px 0' }}>Current Load:</h4>
        {bin.items.length === 0 && <p style={{ color: '#9ca3af', fontSize: '13px', margin: 0 }}>Bin is empty.</p>}
        {bin.items.map((item) => (
          <div key={item.id} className="item-row" data-testid={`item-${item.id}`}>
            <div className="item-details">
              <span className="item-name" data-testid={`item-name-${item.id}`}>
                {item.name}
              </span>
              <span style={{ fontSize: '13px', color: '#6b7280' }}>{item.weightKg} kg</span>
            </div>
            <button
              className="btn-small btn-warning"
              onClick={() => onRemoveItem(bin.id, item.id)}
              data-testid={`remove-${item.id}`}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const [bins, setBins] = useState([]);
  const [archivedBins, setArchivedBins] = useState([]);
  const [form, setForm] = useState({ zone: '', maxWeightKg: '', feePerKg: '' });
  const [itemForms, setItemForms] = useState({});
  const [error, setError] = useState('');

  const fetchBins = useCallback(async () => {
    setBins(await api.getBins());
    setArchivedBins(await api.getArchivedBins());
  }, []);

  useEffect(() => {
    fetchBins().catch((e) => setError(e.message));
  }, [fetchBins]);

  async function handleCreateBin(e) {
    e.preventDefault();
    setError('');
    try {
      await api.createBin(form.zone, form.maxWeightKg, form.feePerKg);
      setForm({ zone: '', maxWeightKg: '', feePerKg: '' });
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRenameBin(id, zone) {
    setError('');
    try {
      await api.renameBin(id, zone);
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleMergeBin(sourceId, targetId) {
    setError('');
    try {
      await api.mergeBin(sourceId, targetId);
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handlePreviewFee(binId, additionalKg) {
    setError('');
    try {
      return await api.previewFee(binId, additionalKg);
    } catch (err) {
      setError(err.message);
      return null;
    }
  }

  async function handleRestoreBin(id) {
    setError('');
    try {
      await api.restoreBin(id);
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteBin(id) {
    setError('');
    try {
      await api.deleteBin(id);
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleAddItem(binId) {
    setError('');
    try {
      const form = itemForms[binId] || {};
      await api.addItem(binId, form.name, form.weight);
      setItemForms((prev) => ({ ...prev, [binId]: { name: '', weight: '' } }));
      await fetchBins();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRemoveItem(binId, itemId) {
    setError('');
    try {
      await api.removeItem(binId, itemId);
    } catch (err) {
      setError(err.message);
    }
  }

  function updateForm(id, field, value) {
    setItemForms((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), [field]: value } }));
  }

  return (
    <div className="container">
      <div className="header-banner">
        <h1 style={{ margin: 0 }}>BinMaster Control</h1>
      </div>

      {error && (
        <div className="banner banner--error" data-testid="error-banner">
          {error}
        </div>
      )}

      <form onSubmit={handleCreateBin} className="bin-card" style={{ display: 'flex', alignItems: 'center', marginBottom: '25px' }}>
        <input
          value={form.zone}
          onChange={(e) => setForm({ ...form, zone: e.target.value })}
          placeholder="Zone Name"
          required
          style={{ width: '180px' }}
        />
        <input
          value={form.maxWeightKg}
          onChange={(e) => setForm({ ...form, maxWeightKg: e.target.value })}
          type="number"
          placeholder="Capacity (kg)"
          required
          style={{ width: '120px' }}
        />
        <input
          value={form.feePerKg}
          onChange={(e) => setForm({ ...form, feePerKg: e.target.value })}
          type="number"
          step="0.01"
          placeholder="Fee/kg"
          required
          style={{ width: '90px' }}
        />
        <button type="submit" data-testid="create-bin-btn">
          Register Bin
        </button>
      </form>

      <div className="bin-grid" data-testid="bin-grid">
        {bins.map((bin) => (
          <BinCard
            key={bin.id}
            bin={bin}
            allBins={bins}
            itemForm={itemForms[bin.id] || {}}
            onFormChange={updateForm}
            onDeleteBin={handleDeleteBin}
            onRenameBin={handleRenameBin}
            onMergeBin={handleMergeBin}
            onPreviewFee={handlePreviewFee}
            onAddItem={handleAddItem}
            onRemoveItem={handleRemoveItem}
          />
        ))}

        {archivedBins.length > 0 && (
          <div className="bin-card" style={{ background: '#f8fafc' }} data-testid="archived-panel">
            <h4 style={{ margin: '0 0 10px 0' }}>Archived Bins:</h4>
            {archivedBins.map((bin) => (
              <div key={bin.id} className="item-row" data-testid={`archived-bin-${bin.id}`}>
                <span>{bin.zone}</span>
                <button
                  className="btn-small"
                  onClick={() => handleRestoreBin(bin.id)}
                  data-testid={`restore-btn-${bin.id}`}
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
