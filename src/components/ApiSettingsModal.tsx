import { useState } from 'react';
import type { ApiSettings, ApiTier } from '../types';
import { DEFAULT_SOLANA_RPC } from '../lib/coingeckoApi';

interface Props {
  settings: ApiSettings;
  onSave: (next: ApiSettings) => void;
  onClose: () => void;
}

export function ApiSettingsModal({ settings, onSave, onClose }: Props) {
  const [tier, setTier] = useState<ApiTier>(settings.tier);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [solanaRpcUrl, setSolanaRpcUrl] = useState(settings.solanaRpcUrl);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      tier,
      apiKey: apiKey.trim(),
      solanaRpcUrl: solanaRpcUrl.trim() || DEFAULT_SOLANA_RPC,
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div className="modal-card">
        <div className="modal-head">
          <h2 id="settings-title">CoinGecko API &amp; Solana RPC Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="settings-form">
          <p className="modal-note">
            Works out-of-the-box at <strong>$0</strong> on the public CoinGecko GeckoTerminal tier.
            Keys and RPC URLs are saved strictly in your local browser storage.
          </p>

          <label className="field">
            <span>CoinGecko API Tier</span>
            <select value={tier} onChange={(e) => setTier(e.target.value as ApiTier)}>
              <option value="public">Public ($0 · api.geckoterminal.com/api/v2)</option>
              <option value="demo">Demo Key (api.coingecko.com/api/v3/onchain)</option>
              <option value="pro">Analyst / Pro Key (pro-api.coingecko.com/api/v3/onchain)</option>
            </select>
          </label>

          {tier !== 'public' && (
            <label className="field">
              <span>{tier === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'}</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="CG-..."
                autoComplete="off"
              />
            </label>
          )}

          <label className="field">
            <span>Solana Mainnet JSON-RPC URL</span>
            <input
              type="url"
              value={solanaRpcUrl}
              onChange={(e) => setSolanaRpcUrl(e.target.value)}
              placeholder={DEFAULT_SOLANA_RPC}
            />
            <span className="field-hint">
              Used for live <code>getAccountInfo</code> (mint/freeze/supply) and{' '}
              <code>getTokenLargestAccounts</code> (top-10 whale share).
            </span>
          </label>

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setTier('public');
                setApiKey('');
                setSolanaRpcUrl(DEFAULT_SOLANA_RPC);
              }}
            >
              Reset Defaults
            </button>
            <div className="modal-actions-right">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save &amp; Reload
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
