/*
 * eIsland - A sleek, Apple Dynamic Island inspired floating widget for Windows,
 * https://github.com/JNTMTMTM/eIsland
 *
 * Copyright (C) 2026 JNTMTMTM
 * Copyright (C) 2026 pyisland.com
 *
 * Original author: JNTMTMTM[](https://github.com/JNTMTMTM)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 */

/**
 * @file NetworkServiceToolSection.tsx
 * @description 工具箱网络服务模块（IP 信息查询）
 * @author 鸡哥
 */

import { useCallback, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

type IpInfoData = Record<string,string>;

/**
 * 网络服务模块主视图。
 */
export function NetworkServiceToolSection(): ReactElement {
  const { t } = useTranslation();
  const [ipInput, setIpInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [local, setLocal] = useState('');
  const [result, setResult] = useState<IpInfoData | null>(null);

  const handleQueryIpInfo = useCallback(async (): Promise<void> => {
    if (loading) return;
    setErrorMessage('');
    setLocal('');
    setResult(null);
    const ip = ipInput.trim();
    if (!ip) {
      setErrorMessage(t('maxExpand.toolbox.networkService.ipinfo.emptyIp'));
      return;
    }
    setLoading(true);
    try {
      const value = await window.api.toolLookup(ip);
      if (value.kind === 'local' || value.kind === 'loopback') {
        setLocal(t('maxExpand.toolbox.networkService.ipinfo.'+value.kind));
      } else if (value.kind === 'invalid') {
        setErrorMessage(t('maxExpand.toolbox.networkService.ipinfo.invalid'));
      } else if (value.info?.ip) {
        setResult(value.info);
      } else {
        setErrorMessage(t('maxExpand.toolbox.networkService.ipinfo.failed'));
      }
    } catch {
      setErrorMessage(t('maxExpand.toolbox.networkService.ipinfo.failed'));
    } finally {
      setLoading(false);
    }
  }, [loading, ipInput, t]);

  return (
    <div className="settings-cards">
      <div className="settings-card">
        <div className="settings-card-header">
          <div className="settings-card-title">{t('maxExpand.toolbox.networkService.title')}</div>
          <div className="settings-card-subtitle">{t('maxExpand.toolbox.networkService.subtitle')}</div>
        </div>
        <div className="settings-card-body">
          <div className="ipinfo-input-row">
            <input
              type="text"
              className="ipinfo-input"
              placeholder={t('maxExpand.toolbox.networkService.ipinfo.ipPlaceholder')}
              value={ipInput}
              disabled={loading}
              onChange={(e) => {setIpInput(e.target.value); setErrorMessage(''); setResult(null); setLocal('');}}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleQueryIpInfo(); }}
            />
            <button
              className={`ipinfo-btn ipinfo-btn-query ${loading ? 'disabled' : ''}`}
              type="button"
              disabled={loading}
              onClick={handleQueryIpInfo}
            >
              {loading
                ? t('maxExpand.toolbox.networkService.ipinfo.querying')
                : t('maxExpand.toolbox.networkService.ipinfo.queryBtn')}
            </button>
          </div>

          {local && <div className="ipinfo-result-card" role="status">{local}</div>}
          {errorMessage && <div role="alert" className="ipinfo-error">{errorMessage}</div>}

          {result && (
            <div className="ipinfo-result-card">
              <div className="ipinfo-result-header">
                <span className="ipinfo-result-ip">{String(result.ip || '-')}</span>
                <span className="ipinfo-result-badge">{String(result.asn || '-')}</span>
              </div>
              <div className="ipinfo-result-grid">
                <div className="ipinfo-result-item">
                  <span className="ipinfo-result-label">{t('maxExpand.toolbox.networkService.ipinfo.region')}</span>
                  <span className="ipinfo-result-value">{String(result.region || '-')}</span>
                </div>
                <div className="ipinfo-result-item">
                  <span className="ipinfo-result-label">ISP</span>
                  <span className="ipinfo-result-value">{String(result.isp || '-')}</span>
                </div>
                <div className="ipinfo-result-item">
                  <span className="ipinfo-result-label">{t('maxExpand.toolbox.networkService.ipinfo.llc')}</span>
                  <span className="ipinfo-result-value">{String(result.llc || '-')}</span>
                </div>
                <div className="ipinfo-result-item">
                  <span className="ipinfo-result-label">{t('maxExpand.toolbox.networkService.ipinfo.ipRange')}</span>
                  <span className="ipinfo-result-value">{String(result.beginip || '-')} ~ {String(result.endip || '-')}</span>
                </div>
                <div className="ipinfo-result-item">
                  <span className="ipinfo-result-label">{t('maxExpand.toolbox.networkService.ipinfo.latitude')}</span>
                  <span className="ipinfo-result-value">{result.latitude !== undefined ? String(result.latitude) : '-'}</span>
                </div>
                <div className="ipinfo-result-item">
                  <span className="ipinfo-result-label">{t('maxExpand.toolbox.networkService.ipinfo.longitude')}</span>
                  <span className="ipinfo-result-value">{result.longitude !== undefined ? String(result.longitude) : '-'}</span>
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
