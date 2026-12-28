/*
 * eIsland - A sleek, Apple Dynamic Island inspired floating widget for Windows, built with Electron.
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
 * @file useTranslateTool.ts
 * @description 翻译工具服务状态复用 Hook。
 * @author 鸡哥
 */

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export interface UseTranslateToolResult {
  sourceLang: string;
  targetLang: string;
  sourceText: string;
  resultText: string;
  translating: boolean;
  error?: string;
  detected?: string;
  copied?: boolean;
  openWebsite?: () => void;
  setSourceLang: (lang: string) => void;
  setTargetLang: (lang: string) => void;
  setSourceText: (text: string) => void;
  handleSwapLanguages: () => void;
  handleTranslate: () => void;
  handleCopyResult: () => void;
  handleClearAll: () => void;
}

/** 复用工具箱翻译服务，并暴露 UI 状态与操作。 */
export function useTranslateTool(): UseTranslateToolResult {
  const { t } = useTranslation();
  const [sourceLang, changeFrom] = useState('auto');
  const [targetLang, changeTo] = useState('en');
  const [sourceText, changeText] = useState('');
  const [resultText, setResultText] = useState('');
  const [error, setError] = useState('');
  const [detected, setDetected] = useState('');
  const [copied, setCopied] = useState(false);
  const [translating, setTranslating] = useState(false);
  const current = useRef(0);
  const busy = useRef(false);
  function reset(): void {
    ++current.current;
    setError('');
    setResultText('');
    setCopied(false);
    setDetected('');
  }
  function setSourceLang(lang: string): void { reset(); changeFrom(lang); }
  function setTargetLang(lang: string): void { reset(); changeTo(lang); }
  function setSourceText(value: string): void { reset(); changeText(value); }
  function handleSwapLanguages(): void {
    const source = sourceLang === 'auto' ? detected : sourceLang;
    if (!source) return;
    reset();
    changeFrom(targetLang);
    changeTo(source);
    if (resultText) {
      changeText(resultText);
      setResultText(sourceText);
    }
  }
  async function handleTranslate(): Promise<void> {
    if (!sourceText.trim() || busy.current) return;
    reset();
    const id = current.current;
    if (new TextEncoder().encode(sourceText).length > 3000) {
      setError('length');
      return;
    }
    busy.current = true;
    setTranslating(true);
    try {
      const value = await window.api.toolTranslate(sourceText,sourceLang,targetLang);
      if (current.current !== id) return;
      if (!value.text) setError(value.error || 'offline');
      else {
        setDetected(value.detected || '');
        setResultText(value.text);
      }
    } catch {
      if (current.current === id) setError('offline');
    } finally {
      busy.current = false;
      setTranslating(false);
    }
  }
  async function handleCopyResult(): Promise<void> {
    if (!resultText) return;
    const id = current.current;
    try {
      await navigator.clipboard.writeText(resultText);
      if (id === current.current) { setCopied(true); setError(''); }
    } catch { if (id === current.current) setError('copy'); }
  }
  async function openWebsite(): Promise<void> {
    try { if ((await window.api.toolWebsite('translator')).opened) return; } catch {}
    setError('browser');
  }
  return {
    sourceLang,targetLang,sourceText,resultText,translating,detected,copied,
    error:error ? t('maxExpand.toolbox.translate.errors.'+error) : '',
    setSourceLang,setTargetLang,setSourceText,handleSwapLanguages,handleTranslate,handleCopyResult,
    handleClearAll: () => setSourceText(''),openWebsite,
  };
}
