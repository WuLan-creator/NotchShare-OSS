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
 * @file useTranslateTool.test.ts
 * @description 翻译 Hook 真实会话与网络接口、语言交换、加载守卫、错误反馈和剪贴板测试。
 * @author 鸡哥
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTranslateTool } from '../useTranslateTool';
import { renderWithHooks, resetLifecycle } from '../../../setting/hooks/test/settingsCoverageHarness';

const translate = vi.hoisted(() => {
  vi.stubGlobal('window', { location: { hostname: 'app' } });
  return vi.fn<(key: string) => string>((key) => key);
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: translate }) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../../../../../../test/elementHarness')).hookMocks,
  ...(await import('../../../setting/hooks/test/settingsCoverageHarness')).lifecycleHooks
}));

const request=vi.fn<Window['api']['toolTranslate']>();
const writeText=vi.fn<(text:string)=>Promise<void>>();
const getItem=vi.fn<Storage['getItem']>();
function view(){return renderWithHooks(useTranslateTool);}
beforeEach(()=>{
  resetLifecycle();
  vi.clearAllMocks();
  request.mockResolvedValue({text:'Hello',detected:'zh'});
  writeText.mockResolvedValue(undefined);
  vi.stubGlobal('window',{api:{toolTranslate:request}});
  vi.stubGlobal('localStorage',{getItem});
  vi.stubGlobal('navigator',{clipboard:{writeText}});
});
afterEach(()=>vi.unstubAllGlobals());

describe('translation without a legacy account',()=>{
  it('never reads a token or submits from a field edit',async()=>{
    getItem.mockImplementation(()=>{throw Error('private storage');});
    view().setSourceText('你好');
    expect(request).not.toHaveBeenCalled();
    await view().handleTranslate();
    expect(request).toHaveBeenCalledWith('你好','auto','en');
    expect(getItem).not.toHaveBeenCalled();
    expect(view().resultText).toBe('Hello');
    await view().handleCopyResult();
    expect(writeText).toHaveBeenCalledWith('Hello');
    view().handleSwapLanguages();
    expect(view()).toMatchObject({sourceLang:'en',targetLang:'zh',sourceText:'Hello',resultText:'你好'});
    view().handleClearAll();
    expect(view()).toMatchObject({resultText:'',sourceText:''});
  });
  it('skips blank input and copy without a result',async()=>{
    view().setSourceText('   ');
    await view().handleTranslate();
    await view().handleCopyResult();
    expect(request).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });
  it('uses explicit languages and drops a stale answer when the source changes',async()=>{
    const t=Promise.withResolvers<{text:string}>();
    request.mockReturnValueOnce(t.promise);
    view().setSourceLang('ru');view().setTargetLang('zh');view().setSourceText('Привет');
    const pending=view().handleTranslate();
    expect(view().translating).toBe(true);
    await view().handleTranslate();
    expect(request).toHaveBeenCalledExactlyOnceWith('Привет','ru','zh');
    view().setSourceText('again');
    t.resolve({text:'你好'});
    await pending;
    expect(view()).toMatchObject({sourceText:'again',resultText:'',translating:false});
  });
  it.each(['offline','quota','language','unavailable','busy'])('keeps %s out of the copyable result and allows a retry',async error=>{
    request.mockResolvedValueOnce({error});
    view().setSourceText('你好');
    await view().handleTranslate();
    expect(view().error).toContain(error);
    await view().handleCopyResult();
    expect(writeText).not.toHaveBeenCalled();
    await view().handleTranslate();
    expect(view().resultText).toBe('Hello');
  });
  it('recovers after rejection and never submits an oversized request',async()=>{
    request.mockRejectedValueOnce(Error('offline'));
    view().setSourceText('answer');
    await view().handleTranslate();
    expect(view().translating).toBe(false);
    expect(view().error).toContain('offline');
    view().setSourceText('中'.repeat(1001));
    await view().handleTranslate();
    expect(request).toHaveBeenCalledOnce();
    expect(view().error).toContain('length');
  });
});
