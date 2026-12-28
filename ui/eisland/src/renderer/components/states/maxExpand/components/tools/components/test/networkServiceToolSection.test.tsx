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
 * @file networkServiceToolSection.test.tsx
 * @description 验证 IP 查询的输入、请求、加载互斥、响应兼容与失败分支。
 * @author 鸡哥
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, text, value } from '../../../../test/componentHarness';
import { NetworkServiceToolSection } from '../NetworkServiceToolSection';
import { fire, fireAsync } from './toolTestEvents';

type Response = Awaited<ReturnType<Window['api']['toolLookup']>>;
const netFetch = vi.fn<Window['api']['toolLookup']>();

describe('NetworkServiceToolSection', () => {
  beforeEach(() => {
    netFetch.mockReset();
    netFetch.mockResolvedValue({kind:'loopback'});
    vi.stubGlobal('window', { api: { toolLookup: netFetch } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('空白输入显示提示且不发送请求', async () => {
    fire(render(NetworkServiceToolSection), 'input', 'onChange', 0, { target: { value: '  ' } });
    await fireAsync(render(NetworkServiceToolSection), 'button', 'onClick');
    expect(netFetch).not.toHaveBeenCalled();
    expect(text(render(NetworkServiceToolSection))).toContain('ipinfo.emptyIp');
    expect(value(render(NetworkServiceToolSection), 'button', 'disabled')).toBe(false);
  });

  it.each(['local','loopback','invalid'])('displays the local classification %s',async kind=>{
    netFetch.mockResolvedValueOnce({kind});
    fire(render(NetworkServiceToolSection),'input','onChange',0,{target:{value:' 127.0.0.1 '}});
    await fireAsync(render(NetworkServiceToolSection),'button','onClick');
    expect(netFetch).toHaveBeenCalledWith('127.0.0.1');
    expect(text(render(NetworkServiceToolSection))).toContain('ipinfo.'+kind);
  });
  it('keeps zero coordinates and clears stale results after a change',async()=>{
    netFetch.mockResolvedValueOnce({info:{ip:'8.8.8.8',latitude:'0',longitude:'0'}});
    fire(render(NetworkServiceToolSection),'input','onChange',0,{target:{value:'8.8.8.8'}});
    await fireAsync(render(NetworkServiceToolSection),'button','onClick');
    const tree=render(NetworkServiceToolSection);
    expect(value(tree,'.ipinfo-result-ip','children')).toBe('8.8.8.8');
    expect(value(tree,'.ipinfo-result-value','children',4)).toBe('0');
    expect(value(tree,'.ipinfo-result-value','children',5)).toBe('0');
    expect(value(tree,'.ipinfo-result-badge','children')).toBe('-');
    fire(tree,'input','onChange',0,{target:{value:'::1'}});
    expect(nodes(render(NetworkServiceToolSection),'.ipinfo-result-card')).toHaveLength(0);
  });
  it.each([{error:'offline'},{info:{}},{kind:'public'}])('reports failed lookups and offers retry',async response=>{
    netFetch.mockResolvedValueOnce(response);
    fire(render(NetworkServiceToolSection),'input','onChange',0,{target:{value:'8.8.8.8'}});
    await fireAsync(render(NetworkServiceToolSection),'button','onClick');
    const tree=render(NetworkServiceToolSection);
    expect(text(tree)).toContain('ipinfo.failed');
    expect(value(tree,'button','disabled')).toBe(false);
  });
  it('请求挂起时禁用查询并防止重复请求，异常后恢复', async () => {
    const deferred = Promise.withResolvers<Response>();
    netFetch.mockReturnValue(deferred.promise);
    fire(render(NetworkServiceToolSection), 'input', 'onChange', 0, { target: { value: '::1' } });
    const pending = fireAsync(render(NetworkServiceToolSection), 'button', 'onClick');
    expect(value(render(NetworkServiceToolSection), 'button', 'disabled')).toBe(true);
    await fireAsync(render(NetworkServiceToolSection), 'button', 'onClick');
    expect(netFetch).toHaveBeenCalledOnce();
    deferred.reject(new Error('offline'));
    await pending;
    expect(text(render(NetworkServiceToolSection))).toContain('ipinfo.failed');
    expect(value(render(NetworkServiceToolSection), 'button', 'disabled')).toBe(false);
  });

  it('非Enter不请求，Enter触发查询', async () => {
    fire(render(NetworkServiceToolSection), 'input', 'onChange', 0, { target: { value: '127.0.0.1' } });
    fire(render(NetworkServiceToolSection), 'input', 'onKeyDown', 0, { key: 'Escape' });
    expect(netFetch).not.toHaveBeenCalled();
    fire(render(NetworkServiceToolSection), 'input', 'onKeyDown', 0, { key: 'Enter' });
    await vi.waitFor(() => { expect(nodes(render(NetworkServiceToolSection), '.ipinfo-result-card')).toHaveLength(1); });
  });
});
