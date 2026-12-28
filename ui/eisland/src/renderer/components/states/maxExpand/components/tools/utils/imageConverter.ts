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
 * @file imageConverter.ts
 * @description 格式工厂图片格式转换工具函数（前端实现）
 * @author 鸡哥
 */
import type {
  FormatFactoryIcoOutputSize,
  FormatFactoryImageOutputFormat,
} from '../config/formatFactoryToolConfig';

export interface ConvertImageInRendererParams {
  filePath: string;
  source?: string;
  targetFormat: FormatFactoryImageOutputFormat;
  icoSize: FormatFactoryIcoOutputSize;
  quality?: number;
}

export interface ConvertImageInRendererResult {
  success: boolean;
  canceled?: boolean;
  outputPath?: string;
  fileSize?: number;
  error?: string;
}

function getFileBaseName(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  const name = parts[parts.length - 1] || `converted-${Date.now()}`;
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // 本地资源协议与页面不同源，启用 CORS 才能继续导出画布。
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = dataUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality = 1): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error('canvas encode failed'));
    }, mime, quality);
  });
}

async function buildIcoBlobFromPng(pngBlob: Blob, iconSize: number): Promise<Blob> {
  const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());

  const header = new Uint8Array(6 + 16);
  const view = new DataView(header.buffer);

  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true);
  view.setUint16(4, 1, true);

  header[6] = iconSize >= 256 ? 0 : iconSize;
  header[7] = iconSize >= 256 ? 0 : iconSize;
  header[8] = 0;
  header[9] = 0;
  view.setUint16(10, 1, true);
  view.setUint16(12, 32, true);
  view.setUint32(14, pngBytes.byteLength, true);
  view.setUint32(18, 22, true);

  return new Blob([header, pngBytes], { type: 'image/x-icon' });
}

// Chromium silently encodes unsupported toBlob types as PNG. A .bmp file
// needs a real bitmap header, BGR rows and four-byte scanline alignment.
export function bitmap(canvas: HTMLCanvasElement): Blob {
  const {width,height} = canvas;
  const row = (width * 3 + 3) & ~3;
  if (row * height > 96*1024*1024-54) throw Error('image too large');
  const pixels = canvas.getContext('2d')!.getImageData(0,0,width,height).data;
  const bytes = new Uint8Array(54+row*height);
  const view = new DataView(bytes.buffer);
  bytes[0]=0x42; bytes[1]=0x4d;
  view.setUint32(2,bytes.length,true);
  view.setUint32(10,54,true);
  view.setUint32(14,40,true);
  view.setUint32(18,width,true);
  view.setUint32(22,height,true);
  view.setUint16(26,1,true);
  view.setUint16(28,24,true);
  view.setUint32(34,row*height,true);
  for(let y=0;y<height;y++){
    let offset=54+row*(height-1-y);
    for(let x=0;x<width;x++){
      const p=(y*width+x)*4;
      bytes[offset++]=pixels[p+2];
      bytes[offset++]=pixels[p+1];
      bytes[offset++]=pixels[p];
    }
  }
  return new Blob([bytes],{type:'image/bmp'});
}
async function save(blob: Blob, name: string): Promise<ConvertImageInRendererResult> {
  if(window.api.toolSaveImage){
    const result = await window.api.toolSaveImage(name,new Uint8Array(await blob.arrayBuffer()));
    return {success:!!result.outputPath,outputPath:result.outputPath,fileSize:blob.size,canceled:result.canceled};
  }
  triggerBlobDownload(blob,name);
  return {success:true,outputPath:name,fileSize:blob.size};
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/**
 * 在渲染进程执行图片格式转换并触发保存。
 */
export async function convertImageInRenderer(params: ConvertImageInRendererParams): Promise<ConvertImageInRendererResult> {
  const { filePath, targetFormat, icoSize, quality = 1 } = params;

  try {
    const dataUrl = params.source || await window.api.loadWallpaperFile(filePath);
    if (!dataUrl) {
      return { success: false, error: 'load source image failed' };
    }

    const img = await loadImage(dataUrl);
    if(img.width*img.height>32000000 && targetFormat!=='ico')return {success:false};
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { success: false, error: 'canvas context unavailable' };
    }

    if (targetFormat === 'ico') {
      canvas.width = icoSize;
      canvas.height = icoSize;
      ctx.clearRect(0, 0, icoSize, icoSize);

      const ratio = Math.min(icoSize / img.width, icoSize / img.height);
      const drawWidth = Math.max(1, Math.round(img.width * ratio));
      const drawHeight = Math.max(1, Math.round(img.height * ratio));
      const dx = Math.floor((icoSize - drawWidth) / 2);
      const dy = Math.floor((icoSize - drawHeight) / 2);
      ctx.drawImage(img, dx, dy, drawWidth, drawHeight);

      const pngBlob = await canvasToBlob(canvas, 'image/png', 1);
      const icoBlob = await buildIcoBlobFromPng(pngBlob, icoSize);
      const outputName = `${getFileBaseName(filePath)}-${icoSize}x${icoSize}.ico`;
      return await save(icoBlob,outputName);
    }

    canvas.width = img.width;
    canvas.height = img.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const mime = targetFormat === 'jpg' ? 'image/jpeg' : targetFormat === 'webp' ? 'image/webp' : 'image/png';
    const encoded = await canvasToBlob(canvas,targetFormat==='bmp'?'image/bmp':mime,quality);
    const blob = targetFormat==='bmp' && encoded.type==='image/png' ? bitmap(canvas) : encoded;
    return await save(blob,getFileBaseName(filePath)+'.'+targetFormat);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: message || 'convert failed',
    };
  }
}
