import {Component,lazy,Suspense,useState,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import i18n from '../../i18n';
import {labels} from '../../../../../app/island-studio/tool-view.mjs';
import type {DownloadPageKey} from '../states/maxExpand/components/tools/config/downloadToolConfig';
import type {FileCompressionPageKey} from '../states/maxExpand/components/tools/config/fileCompressionToolConfig';
import type {FormatFactoryPageKey} from '../states/maxExpand/components/tools/config/formatFactoryToolConfig';
import '../../styles/settings/modules/settings-layout.css';
import '../../styles/settings/modules/settings-url-favorites.css';
import '../../styles/settings/modules/settings-world-clock.css';
import './island-tools.css';

// This entry is attached only inside the live island. Load one feature and
// its real store bindings, without the desktop shell, settings or updater.
const Clock=lazy(()=>import('../states/maxExpand/components/worldClock/components/WorldClockTab').then(m=>({default:m.WorldClockTab})));
const Favorites=lazy(()=>import('../states/maxExpand/components/urlFavorites/components/UrlFavoritesTab').then(m=>({default:m.UrlFavoritesTab})));
const Downloads=lazy(()=>import('../states/maxExpand/components/tools/components/DownloadToolSection').then(m=>({default:m.DownloadToolSection})));
const Software=lazy(()=>import('../states/maxExpand/components/tools/components/SoftwareToolSection').then(m=>({default:m.SoftwareToolSection})));
const Translate=lazy(()=>import('../states/maxExpand/components/tools/components/TranslateToolSection').then(m=>({default:m.TranslateToolSection})));
const FileTools=lazy(()=>import('../states/maxExpand/components/tools/components/FileServiceToolSection').then(m=>({default:m.FileServiceToolSection})));
const Encoding=lazy(()=>import('../states/maxExpand/components/tools/components/EncodingServiceToolSection').then(m=>({default:m.EncodingServiceToolSection})));
const Network=lazy(()=>import('../states/maxExpand/components/tools/components/NetworkServiceToolSection').then(m=>({default:m.NetworkServiceToolSection})));
const Compress=lazy(()=>import('../states/maxExpand/components/tools/components/FileCompressionToolSection').then(m=>({default:m.FileCompressionToolSection})));
const Convert=lazy(()=>import('../states/maxExpand/components/tools/components/FormatFactoryToolSection').then(m=>({default:m.FormatFactoryToolSection})));

const params=new URLSearchParams(location.search);
const tool=params.get('tool')||'';
const locale=params.get('language')||'';
const language=['zh-CN','zh-TW','en-US','ja-JP'].includes(locale)?locale:'en-US';
const text=labels(language);
const title=Object.hasOwn(text,tool)&&typeof text[tool]==='string'?text[tool]:text.failure;
document.documentElement.lang=language;
function applyTheme(value:unknown) {
  document.documentElement.dataset.theme=value==='light'?'light':'dark';
}
applyTheme(params.get('theme'));
window.addEventListener('island-theme',event=>applyTheme((event as CustomEvent).detail));

function Content() {
  const [download,setDownload]=useState<DownloadPageKey>('create');
  const [compress,setCompress]=useState<FileCompressionPageKey>('imageCompression');
  const [convert,setConvert]=useState<FormatFactoryPageKey>('image');
  switch(tool){
    case 'worldClock':return <Clock compact/>;
    case 'urlFavorites':return <Favorites/>;
    case 'download':return <Downloads downloadPage={download} setDownloadPage={setDownload}/>;
    case 'software':return <Software/>;
    case 'translate':return <Translate/>;
    case 'fileService':return <FileTools/>;
    case 'encodingService':return <Encoding/>;
    case 'networkService':return <Network/>;
    case 'fileCompression':return <Compress fileCompressionPage={compress} setFileCompressionPage={setCompress}/>;
    case 'formatFactory':return <Convert formatFactoryPage={convert} setFormatFactoryPage={setConvert}/>;
    default:return <p role="alert">{text.failure}</p>;
  }
}

class PanelBoundary extends Component<{children:ReactNode}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<p role="alert">{text.failure}</p>:this.props.children;}
}

void i18n.changeLanguage(language).then(()=>{
  createRoot(document.getElementById('root')!).render(
    <main className="max-expand-settings-panel" data-tool={tool} aria-label={title}>
      <PanelBoundary>
        <Suspense fallback={<span className="tool-loading" role="status">{title}</span>}>
          <Content/>
        </Suspense>
      </PanelBoundary>
    </main>
  );
});
