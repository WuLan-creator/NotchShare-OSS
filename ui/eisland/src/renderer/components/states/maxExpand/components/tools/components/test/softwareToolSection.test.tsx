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
 * @file softwareToolSection.test.tsx
 * @description 验证推荐软件的加载、空态、刷新、反馈及下载事件。
 * @author 鸡哥
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushEffects, nodes, render, text, value } from '../../../../test/componentHarness';
import { SoftwareToolSection } from '../SoftwareToolSection';
import { fire } from './toolTestEvents';

const apps=vi.fn<Window['api']['toolApps']>();
const website=vi.fn<Window['api']['toolWebsite']>();
const entry={id:'handle',name:'Editor',available:true,icon:'data:image/png;base64,AA=='};

describe('SoftwareToolSection',()=>{
  beforeEach(()=>{
    apps.mockReset().mockResolvedValue({items:[entry]});
    website.mockReset().mockResolvedValue({opened:true});
    vi.stubGlobal('window',{api:{toolApps:apps,toolWebsite:website}});
  });
  afterEach(()=>{vi.unstubAllGlobals();});
  const draw=()=>render(SoftwareToolSection,{});
  async function init(){
    draw();flushEffects();
    await vi.waitFor(()=>{expect(text(draw())).not.toContain('software.loading');});
    return draw();
  }
  it('opens local software by handle and removes only a shortcut in edit mode',async()=>{
    const tree=await init();
    expect(text(tree)).toContain('Editor');
    expect(value(tree,'img','draggable')).toBe(false);
    fire(tree,'.quick-open','onClick');
    await Promise.resolve();
    expect(apps).toHaveBeenCalledWith('open','handle');
    fire(draw(),'.quick-manage','onClick');
    fire(draw(),'.quick-remove','onClick');
    expect(apps).toHaveBeenLastCalledWith('remove','handle');
  });
  it('continues to offer a picker when nothing is installed and handles cancellation',async()=>{
    apps.mockResolvedValueOnce({items:[]}).mockResolvedValueOnce({canceled:true});
    const tree=await init();
    expect(text(tree)).toContain('software.empty');
    fire(tree,'.quick-add','onClick');
    await Promise.resolve();
    expect(apps).toHaveBeenLastCalledWith('add',undefined);
    expect(nodes(draw(),'.quick-error')).toHaveLength(0);
  });
  it('adds a directory through the OS picker and lets the user change widget order',async()=>{
    apps.mockResolvedValueOnce({items:[]}).mockResolvedValue({
      items:[{...entry,id:'folder',folder:true,name:'Projects'},entry],
    });
    fire(await init(),'.quick-folder','onClick');
    await Promise.resolve();
    expect(apps).toHaveBeenCalledWith('folder',undefined);
    expect(text(draw())).toContain('Projects');
    fire(draw(),'.quick-manage','onClick');
    fire(draw(),'.quick-down','onClick');
    expect(apps).toHaveBeenLastCalledWith('down','folder');
  });
  it('can open a curated official download page without any account or remote software list',async()=>{
    const tree=await init();
    fire(tree,'button','onClick',1);
    const links=draw();
    expect(text(links)).toContain('Firefox');
    fire(links,'button','onClick',2);
    expect(website).toHaveBeenCalledWith('firefox');
  });
  it('leaves the picker available when a previously saved entry no longer works',async()=>{
    apps.mockResolvedValueOnce({items:[{...entry,available:false}]});
    const tree=await init();
    expect(text(tree)).toContain('errors.missing');
    expect(value(tree,'.quick-add','disabled')).toBe(false);
  });
});
