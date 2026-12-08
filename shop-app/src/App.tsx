import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DiscordSDK } from '@discord/embedded-app-sdk';
import { SiDiscord, SiRoblox } from 'react-icons/si';
import {
  ArrowRight, ArrowUpRight, BadgeCheck, Check, Star, ChevronRight, Crown,
  CircleHelp, Clock3, Coins, Gift, Headphones, LayoutGrid, LockKeyhole,
  MessageCircle, Package, Percent, Search, ShieldCheck, ShoppingBag, Ticket, UsersRound, X, Gamepad2, Grid3X3, CircleDot, Brain, Zap, Trophy, RotateCcw,
} from 'lucide-react';
import './shop.css';
import './discount-prices.css';
import './gift.css';
import './info-panel.css';
import './support-ai.css';
import './games.css';
import { playShopSound, primeShopSound } from './shop-sounds';

type Product = {
  id: string; name: string; category: string; price: number; icon: string;
  description: string; imageUrl?: string; featured?: boolean; roleId?: string;
  originalPrice?: number;
  stock?: number | null;
};
type User = { id?: string; isOwner?: boolean; name: string; tag: string; avatar?: string; guildName?: string };
type Campaign = { discount: number; expiresAt?: string | null };
type Maintenance = { active: boolean; message?: string };
type TicketMessage = { id: string; authorId?: string; authorName?: string; body: string; createdAt: string };
type SupportTicket = {
  id: string;
  subject: string;
  status: string;
  username?: string;
  assignedStaffName?: string;
  assignedStaffId?: string;
  messages?: TicketMessage[];
};
type Order = { id: string; product: string; price: number; createdAt: string; deliveryDeadlineAt?: string; status: string; giftRecipientId?: string; giftRecipientName?: string; cancelReason?: string };
type GuildMember = { id: string; name: string; username: string };
type CoinEntry = { id: string; reason: string; createdAt: string; amount: number; balance: number };
type GuildInfo = { id?: string; icon?: string; iconUrl?: string; icon_url?: string; name?: string };
type BotProfile = { id?: string; avatar?: string; avatarUrl?: string; avatar_url?: string };
type View = 'shop' | 'games' | 'orders' | 'coins' | 'support';

const SUPPORT_QUICK_QUESTIONS = [
  'Siparişim ne zaman teslim edilir?',
  'Siparişimin durumu nedir?',
  'Mağazada hangi ürünler var?',
  'Coin bakiyemi nasıl görebilirim?',
];

const demoProducts: Product[] = [
  { id: 'consigliere', name: 'FR | Consigliere', category: 'Roller', price: 50000, icon: 'crown-gold', description: 'Saygınlığı ve etkisiyle toplulukta öne çık.', featured: true },
  { id: 'king', name: 'FR | KING', category: 'Roller', price: 40000, icon: 'crown-purple', description: 'Gücünü ve tarzını göster.' },
  { id: 'ayyildiz', name: 'FR | AYYILDIZ', category: 'Roller', price: 38000, icon: 'star-crimson', description: 'Topluluğun yıldızı ol.' },
  { id: 'elite', name: 'FR | ELİTE', category: 'Roller', price: 30000, icon: 'diamond-blue', description: 'Özel topluluğun seçimi.' },
  { id: 'robux-manyagi', name: 'FR | Robux Manyağı', category: 'Roller', price: 25000, icon: 'robux-purple', description: 'Robux tutkunu topluluk üyeleri için özel rol.' },
  { id: 'special-role', name: 'Özel Rol', category: 'Özel Rol', price: 10000, icon: 'role-special', description: 'Sana özel bir rol talep et.' },
  { id: 'nitro', name: '1 Aylık Discord Nitro', category: 'Discord', price: 100000, icon: 'nitro-blue', description: 'Nitro siparişin manuel olarak teslim edilir.' },
  { id: 'robux-100', name: '100 Robux', category: 'Roblox', price: 10000, icon: 'robux-red', description: 'Roblox hesabına 100 Robux siparişi.' },
  { id: 'robux-500', name: '500 Robux', category: 'Roblox', price: 40000, icon: 'robux-red', description: 'Roblox hesabına 500 Robux siparişi.' },
  { id: 'robux-1000', name: '1.000 Robux', category: 'Roblox', price: 75000, icon: 'robux-gold', description: 'Roblox hesabına 1.000 Robux siparişi.' },
  { id: 'robux-2500', name: '2.500 Robux', category: 'Roblox', price: 150000, icon: 'robux-gold', description: 'Roblox hesabına 2.500 Robux siparişi.' },
];
const money = (amount: number) => `${Number(amount || 0).toLocaleString('tr-TR')} Coin`;
const activityMode = typeof window !== 'undefined' && window.parent !== window;
const clientIdFromEnv = String(import.meta.env.VITE_DISCORD_CLIENT_ID || '');
const shopRoleOrder = ['FR | CONSIGLIERE', 'FR | KING', 'FR | AYYILDIZ', 'FR | ELITE', 'FR | ROBUX MANYAGI'];
const shopRolePrices: Record<string, number> = {
  'FR | CONSIGLIERE': 50000, 'FR | KING': 40000, 'FR | AYYILDIZ': 38000,
  'FR | ELITE': 30000, 'FR | ROBUX MANYAGI': 25000,
};
function safeGet(key: string) { try { return sessionStorage.getItem(key) || localStorage.getItem(key) || ''; } catch { return ''; } }
function safeSet(key: string, value: string) { try { sessionStorage.setItem(key, value); localStorage.setItem(key, value); } catch { /* Embedded session can remain in memory. */ } }
function safeRemove(key: string) { try { sessionStorage.removeItem(key); localStorage.removeItem(key); } catch { /* Storage may be unavailable in an embedded browser. */ } }
function normalizedRole(name: string) {
  const normalized = name.replace(/[♛♕⚕✦◇◆•·⋅]/g, '').replace(/^.*?(?=FR\s*\|)/i, '').replace(/\s+/g, ' ').trim().toLocaleUpperCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return normalized === 'FR | ELIT' ? 'FR | ELITE' : normalized;
}
function prepareCatalog(items: Product[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (item.category !== 'Roller') return true;
    const role = normalizedRole(item.name);
    if (role === 'FR | EMPEROR' || role === 'FR | AYYILDIZI' || role === 'FR | VIP') return false;
    if (shopRolePrices[role]) {
      if (seen.has(role)) return false;
      seen.add(role);
      item.name = role === 'FR | CONSIGLIERE' ? 'FR | Consigliere' : role === 'FR | ROBUX MANYAGI' ? 'FR | Robux Manyağı' : role === 'FR | VIP' ? 'FR | VİP' : role;
      if (role === 'FR | CONSIGLIERE') {
        item.icon = 'crown-gold';
        item.featured = true;
      }
    }
    return true;
  }).sort((a, b) => {
    const rank = (p: Product) => p.category === 'Roller' && shopRoleOrder.includes(normalizedRole(p.name)) ? shopRoleOrder.indexOf(normalizedRole(p.name)) : 99;
    return rank(a) - rank(b);
  });
}
function ProductArt({ product, large = false }: { product: Product; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  const image = product.imageUrl && !failed;
  const robux = product.category === 'Roblox' || product.icon.toLowerCase().includes('robux');
  const nitro = product.category === 'Discord' || product.icon.toLowerCase().includes('nitro');
  return <div className={`product-art art-${product.icon} ${large ? 'art-large' : ''} ${image ? 'has-photo' : ''}`} aria-hidden="true">
    {image ? <img src={product.imageUrl} alt="" loading="lazy" onError={() => setFailed(true)} /> :
      robux ? <div className="brand-glyph roblox-glyph"><SiRoblox /><span>ROBUX</span></div> :
        nitro ? <div className="brand-glyph discord-glyph"><SiDiscord /></div> :
          <div className="role-crest"><span className="crest-glint" /><span className="crest-core">{product.icon.includes('crown') ? '♛' : product.icon.includes('star') ? '✦' : product.icon.includes('diamond') ? '◆' : product.icon.includes('bolt') ? 'ϟ' : '✧'}</span><span className="crest-rim" /></div>}
  </div>;
}
function BrandMark({ imageUrl, className = '' }: { imageUrl?: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  return imageUrl && !broken
    ? <img className={`brand-mark-image ${className}`} src={imageUrl} alt="" onError={() => setBroken(true)} />
    : <span className={`brand-monogram ${className}`} aria-hidden="true"><b>FR</b><i /></span>;
}
function UserAvatar({ user }: { user: User }) {
  const [failed, setFailed] = useState(false);
  if (!user.avatar || failed) {
    const initials = user.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toLocaleUpperCase('tr-TR') || 'FR';
    return <span className="user-initials" aria-hidden="true">{initials}</span>;
  }
  return <img src={user.avatar} alt="" onError={() => setFailed(true)} />;
}
function BotAvatar({ imageUrl }: { imageUrl: string }) {
  const [failed, setFailed] = useState(false);
  return <img src={failed ? '/assets/shop-bot-avatar.jpg' : imageUrl} alt="" onError={() => setFailed(true)} />;
}
function botAvatarFrom(data: { botAvatarUrl?: string; bot?: BotProfile }) {
  const direct = data.botAvatarUrl || data.bot?.avatarUrl || data.bot?.avatar_url;
  if (direct) return direct;
  const id = data.bot?.id;
  const hash = data.bot?.avatar;
  if (!id || !hash) return '';
  const extension = hash.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${id}/${hash}.${extension}?size=128`;
}
function CoinToken({ small = false, large = false }: { small?: boolean; large?: boolean }) {
  return <span className={`coin-token ${small ? 'coin-small' : ''} ${large ? 'coin-large' : ''}`} role="img" aria-label="FR Coin"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><text x="12" y="12" textAnchor="middle" dominantBaseline="middle">FR</text></svg></span>;
}
function dateText(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleString('tr-TR'); }
function supportStatusLabel(status: string) {
  return ({
    bekliyor: 'Yapay zekâ yanıtı',
    'ekip-bekliyor': 'Ekipte bekliyor',
    acik: 'Destek ekibi yanıtlıyor',
    kilitli: 'Kilitli',
    'frarda-bekliyor': 'FrFamily Shop incelemesinde',
    kapali: 'Kapalı',
  } as Record<string, string>)[status] || 'Durum bilinmiyor';
}
function productDiscountPercent(product: Product, campaign: Campaign | null) {
  const originalPrice = product.originalPrice;
  if (typeof originalPrice !== 'number' || originalPrice <= product.price) return 0;
  return campaign?.discount && campaign.discount > 0
    ? campaign.discount
    : Math.round((originalPrice - product.price) / originalPrice * 100);
}

const ARCADE_GAMES = [
  { id: 'xox', name: 'XOX', detail: 'Klasik strateji', Icon: Grid3X3, players: '2 oyuncu' },
  { id: 'connect', name: 'Dört Bir Yanda', detail: 'Dört taşı sırala', Icon: CircleDot, players: '2 oyuncu' },
  { id: 'draw', name: 'Çiz & Tahmin Et', detail: 'İpuçlarından kelimeyi bul', Icon: Search, players: 'Tek oyuncu' },
  { id: 'quiz', name: 'Bilgi Yarışması', detail: 'Bilgini test et', Icon: Brain, players: 'Tek oyuncu' },
  { id: 'snake', name: 'Yılan Arena', detail: 'Yılanı yönlendir, büyü', Icon: Zap, players: 'Tek oyuncu' },
  { id: 'maze', name: 'Labirent Yarışı', detail: 'Çıkış yolunu bul', Icon: Grid3X3, players: 'Tek oyuncu' },
  { id: 'kart', name: 'Kart Yarışı', detail: 'Engellerden kaçın', Icon: Trophy, players: 'Tek oyuncu' },
  { id: 'memory', name: 'Hafıza Kartları', detail: 'Eşleşen kartları bul', Icon: LayoutGrid, players: 'Tek oyuncu' },
  { id: 'reaction', name: 'Refleks Testi', detail: 'Hızını ölç', Icon: Zap, players: 'Tek oyuncu' },
] as const;
const QUIZ_QUESTIONS = [
  { q: 'Minecraft hangi tür oyundur?', a: ['Sandbox', 'Yarış', 'Spor'], correct: 0 },
  { q: 'HTML ne için kullanılır?', a: ['Veritabanı', 'Web sayfası yapısı', 'Görsel düzenleme'], correct: 1 },
  { q: 'Bir saatte kaç dakika vardır?', a: ['30', '100', '60'], correct: 2 },
  { q: 'Güneş sistemindeki en büyük gezegen hangisidir?', a: ['Jüpiter', 'Mars', 'Venüs'], correct: 0 },
  { q: '2 üzeri 3 kaçtır?', a: ['6', '8', '9'], correct: 1 },
];
function GamesHub() {
  const [game, setGame] = useState<(typeof ARCADE_GAMES)[number]['id']>('xox');
  const [xox, setXox] = useState<string[]>(Array(9).fill(''));
  const [connect, setConnect] = useState<number[]>(Array(42).fill(0));
  const [turn, setTurn] = useState(1);
  const [drawGuess, setDrawGuess] = useState('');
  const [drawSolved, setDrawSolved] = useState(false);
  const [snake, setSnake] = useState([12,11,10]);
  const [snakeFood, setSnakeFood] = useState(17);
  const [snakeScore, setSnakeScore] = useState(0);
  const [mazePos, setMazePos] = useState(0);
  const [kartLane, setKartLane] = useState(1);
  const [kartTurn, setKartTurn] = useState(0);
  const [kartScore, setKartScore] = useState(0);
  const [kartOver, setKartOver] = useState(false);
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizScore, setQuizScore] = useState(0);
  const [quizDone, setQuizDone] = useState(false);
  const [memory, setMemory] = useState<number[]>([]);
  const [matched, setMatched] = useState<number[]>([]);
  const [reactionStarted, setReactionStarted] = useState(false);
  const [reactionTime, setReactionTime] = useState<number | null>(null);
  const [reactionStart, setReactionStart] = useState(0);
  const [reactionReady, setReactionReady] = useState(false);
  const [notice, setNotice] = useState('');
  const reset = () => { setXox(Array(9).fill('')); setConnect(Array(42).fill(0)); setTurn(1); setDrawGuess(''); setDrawSolved(false); setSnake([12,11,10]); setSnakeFood(17); setSnakeScore(0); setMazePos(0); setKartLane(1); setKartTurn(0); setKartScore(0); setKartOver(false); setQuizIndex(0); setQuizScore(0); setQuizDone(false); setMemory([]); setMatched([]); setReactionStarted(false); setReactionTime(null); setReactionReady(false); setNotice(''); };
  const current = ARCADE_GAMES.find((item) => item.id === game)!;
  const xoxWinner = (() => { const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]]; for (const [a,b,c] of lines) if (xox[a] && xox[a] === xox[b] && xox[a] === xox[c]) return xox[a]; return ''; })();
  const dropConnect = (column: number) => { if (connect.some(Boolean) && notice) return; const next=[...connect]; for(let row=5;row>=0;row--){const index=row*7+column;if(!next[index]){next[index]=turn;setConnect(next);const dirs=[[0,1],[1,0],[1,1],[1,-1]];let won=false;for(const [dr,dc] of dirs){let count=1;for(const sign of [-1,1]){let r=row+dr*sign,c=column+dc*sign;while(r>=0&&r<6&&c>=0&&c<7&&next[r*7+c]===turn){count++;r+=dr*sign;c+=dc*sign;}}if(count>=4)won=true;}setNotice(won?`Oyuncu ${turn} kazandı!`:next.every(Boolean)?'Oyun berabere!':'');setTurn(turn===1?2:1);return;}} };
  const quizQuestion = QUIZ_QUESTIONS[quizIndex];
  const moveSnake = (direction: number) => { const head=snake[0]; const next=direction===0?head-5:direction===1?head+1:direction===2?head+5:head-1; if(next<0||next>=25||(direction===1&&head%5===4)||(direction===3&&head%5===0)||snake.includes(next)){setSnake([12,11,10]);setSnakeScore(0);return;} const body=[next,...snake]; if(next===snakeFood){setSnakeScore((v)=>v+1);let food=Math.floor(Math.random()*25);while(body.includes(food))food=Math.floor(Math.random()*25);setSnakeFood(food);}else body.pop();setSnake(body); };
  const mazeWalls = [1,2,7,10,12,17,18,21];
  const moveMaze = (direction: number) => { const row=Math.floor(mazePos/5),col=mazePos%5; const next=direction===0?mazePos-5:direction===1?mazePos+1:direction===2?mazePos+5:mazePos-1; if((direction===0&&row===0)||(direction===1&&col===4)||(direction===2&&row===4)||(direction===3&&col===0)||mazeWalls.includes(next))return;setMazePos(next);if(next===24)setNotice('Çıkışı buldun! Tebrikler.'); };
  const moveKart = (lane: number) => { if(kartOver)return; const nextTurn=kartTurn+1; const obstacle=(nextTurn*7+3)%3; if(lane===obstacle){setKartOver(true);setNotice('Engele çarptın. Yeniden başlatabilirsin.');return;}setKartLane(lane);setKartTurn(nextTurn);setKartScore((v)=>v+10); };
  const pickQuiz = (answer: number) => { if (answer === quizQuestion.correct) setQuizScore((score) => score + 1); if (quizIndex === QUIZ_QUESTIONS.length - 1) setQuizDone(true); else setQuizIndex((index) => index + 1); };
  const startMemory = () => { setMemory([0,1,2,3,4,5,6,7].sort(() => Math.random() - .5).map((v) => Math.floor(v/2))); setMatched([]); setNotice(''); };
  const chooseMemory = (index: number) => { if (matched.includes(index) || memory.length !== 8 || notice) return; const next=[...matched,index]; setMatched(next); const selected=next.slice(-2); if(selected.length===2){ if(memory[selected[0]]===memory[selected[1]]) { if(next.length===8) setNotice('Tebrikler! Tüm eşleşmeleri buldun.'); } else { window.setTimeout(()=>setMatched((old)=>old.filter((v)=>v!==selected[0]&&v!==selected[1])),650); } } };
  const beginReaction = () => { setReactionStarted(true); setReactionReady(false); setReactionTime(null); setNotice('Yeşil alan görünene kadar bekle.'); window.setTimeout(()=>{setReactionReady(true);setReactionStart(performance.now());setNotice('ŞİMDİ TIKLA!');}, 1200 + Math.random()*2200); };
  const clickReaction = () => { if(!reactionStarted){beginReaction();return;} if(!reactionReady){setNotice('Erken tıkladın. Yeniden dene.');setReactionStarted(false);return;} setReactionTime(Math.round(performance.now()-reactionStart));setReactionStarted(false);setNotice(''); };
  return <section className="games-hub">
    <header className="games-heading"><div><p className="eyebrow">FR FAMILY ARCADE</p><h1>Oyun Merkezi</h1><p>Bir oyun seç, hemen oynamaya başla.</p></div><div className="games-heading-mark"><Gamepad2 size={27}/><span>ARCADE</span></div></header>
    <div className="games-layout"><aside className="games-list"><div className="games-list-title"><span>OYUNLAR</span><b>{ARCADE_GAMES.length} OYUN</b></div>{ARCADE_GAMES.map(({id,name,detail,Icon,players},index)=><button key={id} className={`game-select ${game===id?'active':''}`} onClick={()=>{setGame(id);reset();}}><span className="game-select-icon"><Icon size={20}/></span><span className="game-select-copy"><b>{name}</b><small>{detail}</small></span><span className="game-select-number">0{index+1}</span></button>)}</aside>
      <div className="game-stage"><div className="game-stage-top"><div><span className="game-category-label">OYUN SEÇİLDİ</span><h2>{current.name}</h2><p>{current.detail} <i/> {current.players}</p></div><button className="game-reset" onClick={reset}><RotateCcw size={15}/> Yeniden başlat</button></div>
        {game==='xox' && <div className="play-area"><div className="game-status">{xoxWinner?`${xoxWinner} kazandı!`:xox.every(Boolean)?'Oyun berabere!':`Sıra: ${turn===1?'X':'O'}`} </div><div className="xox-board">{xox.map((v,i)=><button key={i} className={`xox-cell ${v==='X'?'mark-x':v==='O'?'mark-o':''}`} disabled={!!v||!!xoxWinner||xox.every(Boolean)} onClick={()=>{const next=[...xox];next[i]=turn===1?'X':'O';setXox(next);setTurn(turn===1?2:1);}}>{v}</button>)}</div><p className="game-help">Aynı cihazda sırayla oynayın. Üç işareti yan yana getiren kazanır.</p></div>}
        {game==='connect' && <div className="play-area"><div className="game-status">{notice || `Sıra: Oyuncu ${turn}`}</div><div className="connect-board">{Array.from({length:7},(_,col)=><button key={col} className="connect-column" onClick={()=>dropConnect(col)} aria-label={`${col+1}. sütuna taş bırak`}>{Array.from({length:6},(_,row)=>{const v=connect[row*7+col];return <span key={row} className={`connect-hole ${v===1?'player-one':v===2?'player-two':''}`}/>})}</button>)}</div><p className="game-help">Sütuna tıklayarak taş bırak. Dikey, yatay veya çapraz dört taşı birleştir.</p></div>}
        {game==='draw' && <div className="play-area quiz-area"><div className="draw-card-art"><span className="draw-art-circle"/><span className="draw-art-line"/><span className="draw-art-square"/></div><span className="eyebrow">TAHMİN ET</span><h3>Bir evin içinde bulunur, zamanı gösterir. Nedir?</h3><div className="draw-answer"><input value={drawGuess} onChange={(event)=>setDrawGuess(event.target.value)} onKeyDown={(event)=>{if(event.key==='Enter'&&drawGuess.trim().toLocaleLowerCase('tr-TR')==='saat')setDrawSolved(true);}} placeholder="Tahminini yaz..."/><button className="game-primary" onClick={()=>setDrawSolved(drawGuess.trim().toLocaleLowerCase('tr-TR')==='saat')}>Kontrol et</button></div>{drawSolved?<p className="game-notice">Doğru cevap! Harika tahmin.</p>:<p className="game-help">İpucu: Duvara asılabilir veya koluna takabilirsin.</p>}</div>}
        {game==='snake' && <div className="play-area"><div className="game-status">Skor: {snakeScore}</div><div className="snake-board">{Array.from({length:25},(_,i)=><span key={i} className={snake.includes(i)?'snake-body':i===snakeFood?'snake-food':''}/>)}</div><div className="arcade-pad"><button onClick={()=>moveSnake(0)}>Yukarı</button><div><button onClick={()=>moveSnake(3)}>Sol</button><button onClick={()=>moveSnake(2)}>Aşağı</button><button onClick={()=>moveSnake(1)}>Sağ</button></div></div><p className="game-help">Yön tuşlarıyla adım adım ilerle, yemeği topla ve kendine çarpma.</p></div>}
        {game==='maze' && <div className="play-area"><div className="game-status">{mazePos===24?'Çıkış bulundu!':`Konum: ${Math.floor(mazePos/5)+1}, ${mazePos%5+1}`}</div><div className="maze-board">{Array.from({length:25},(_,i)=><span key={i} className={`${mazeWalls.includes(i)?'maze-wall':''} ${mazePos===i?'maze-player':''} ${i===24?'maze-exit':''}`}>{mazePos===i?'●':i===24?'◆':''}</span>)}</div><div className="arcade-pad"><button onClick={()=>moveMaze(0)}>Yukarı</button><div><button onClick={()=>moveMaze(3)}>Sol</button><button onClick={()=>moveMaze(2)}>Aşağı</button><button onClick={()=>moveMaze(1)}>Sağ</button></div></div><p className="game-help">Engellere takılmadan sağ alt köşedeki çıkışa ulaş.</p></div>}
        {game==='kart' && <div className="play-area"><div className="kart-score">{kartScore} <small>PUAN</small></div><div className="kart-track">{[0,1,2].map((lane)=><div key={lane} className="kart-lane"><span className="kart-car" style={{opacity:kartLane===lane?1:0}}>FR</span><span className={`kart-obstacle ${((kartTurn+1)*7+3)%3===lane&&!kartOver?'show':''}`}/></div>)}</div><div className="kart-controls"><button disabled={kartOver} onClick={()=>moveKart(0)}>Sol şerit</button><button disabled={kartOver} onClick={()=>moveKart(1)}>Orta şerit</button><button disabled={kartOver} onClick={()=>moveKart(2)}>Sağ şerit</button></div>{kartOver?<button className="game-primary" onClick={reset}>Yeniden yarış</button>:<p className="game-help">Engelin bulunduğu şeritten kaç. Her başarılı hamle 10 puan kazandırır.</p>}</div>}
        {game==='quiz' && <div className="play-area quiz-area">{quizDone?<><Trophy size={38}/><h3>Yarışma tamamlandı</h3><strong className="quiz-final-score">{quizScore} / {QUIZ_QUESTIONS.length}</strong><p>Doğru cevap sayın</p><button className="game-primary" onClick={reset}>Tekrar oyna</button></>:<><div className="quiz-progress"><span>SORU {quizIndex+1} / {QUIZ_QUESTIONS.length}</span><b>{quizScore} DOĞRU</b></div><div className="quiz-progress-track"><i style={{width:`${(quizIndex+1)/QUIZ_QUESTIONS.length*100}%`}}/></div><h3>{quizQuestion.q}</h3><div className="quiz-answers">{quizQuestion.a.map((answer,index)=><button key={answer} onClick={()=>pickQuiz(index)}><span>{String.fromCharCode(65+index)}</span>{answer}</button>)}</div></>}</div>}
        {game==='memory' && <div className="play-area memory-area"><div className="memory-top"><div><h3>Çiftleri bul</h3><p>{matched.length/2} / 4 eşleşme tamamlandı</p></div><button className="game-primary" onClick={startMemory}>Kartları karıştır</button></div><div className="memory-grid">{(memory.length?memory:Array(8).fill(-1)).map((value,index)=>{const open=memory.length>0&&(matched.includes(index)||matched.length%2===1&&matched[matched.length-1]===index);return <button key={index} className={`memory-card ${open?'revealed':''}`} onClick={()=>chooseMemory(index)}>{open?['◆','●','▲','■'][value]:'?'}</button>;})}</div><p className="game-help">Kartları aç ve aynı sembolleri eşleştir.</p>{notice&&<p className="game-notice">{notice}</p>}</div>}
        {game==='reaction' && <div className="play-area reaction-area"><div className="reaction-score">{reactionTime===null?'—':`${reactionTime} ms`}</div><h3>Refleksini ölç</h3><p>{notice||'Başlat düğmesine bas ve renk değiştiğinde hızlıca tıkla.'}</p><button className={`reaction-target ${reactionReady?'ready':''}`} onClick={clickReaction}>{reactionReady?'ŞİMDİ TIKLA':reactionStarted?'BEKLE…':'TESTİ BAŞLAT'}</button>{reactionTime!==null&&<button className="game-primary" onClick={beginReaction}>Yeniden dene</button>}</div>}
      </div>
    </div>
  </section>;
}

export default function App() {
  const [products, setProducts] = useState<Product[]>(demoProducts);
  const [balance, setBalance] = useState(0);
  const [category, setCategory] = useState('Tümü');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Product | null>(null);
  const [specialDescription, setSpecialDescription] = useState('');
  const [giftProduct, setGiftProduct] = useState<Product | null>(null);
  const [giftRecipient, setGiftRecipient] = useState<GuildMember | null>(null);
  const [giftMemberQuery, setGiftMemberQuery] = useState('');
  const [giftMembers, setGiftMembers] = useState<GuildMember[]>([]);
  const [giftMembersLoading, setGiftMembersLoading] = useState(false);
  const [giftMemberSearchError, setGiftMemberSearchError] = useState('');
  const [giftSpecialDescription, setGiftSpecialDescription] = useState('');
  const [giftSubmitting, setGiftSubmitting] = useState(false);
  const [toast, setToast] = useState('');
  const [session, setSession] = useState(() => safeGet('fr_shop_session'));
  const [user, setUser] = useState<User>({ name: 'Discord Kullanıcısı', tag: '@discord-user' });
  const [guild, setGuild] = useState<GuildInfo | null>(null);
  const [vipPurchaseUrl, setVipPurchaseUrl] = useState('');
  const [infoOpen, setInfoOpen] = useState(() => safeGet('fr_shop_info_dismissed') !== '1');
  const [legalOpen, setLegalOpen] = useState<'privacy' | 'terms' | 'delivery' | 'cookies' | null>(null);
  const [botAvatarUrl, setBotAvatarUrl] = useState('/assets/shop-bot-avatar.jpg');
  const [activityError, setActivityError] = useState('');
  const [loading, setLoading] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [activeView, setActiveView] = useState<View>(() => new URLSearchParams(window.location.search).has('supportTicket') ? 'support' : 'shop');
  const [orders, setOrders] = useState<Order[]>([]);
  const [coinHistory, setCoinHistory] = useState<CoinEntry[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [teamTickets, setTeamTickets] = useState<SupportTicket[]>([]);
  const [supportTeamAccess, setSupportTeamAccess] = useState(false);
  const [supportIsOwner, setSupportIsOwner] = useState(false);
  const [supportInboxMode, setSupportInboxMode] = useState<'my' | 'team'>('my');
  const [selectedTicketId, setSelectedTicketId] = useState(() => new URLSearchParams(window.location.search).get('supportTicket') || '');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportSending, setSupportSending] = useState(false);
  const [supportCreating, setSupportCreating] = useState(false);
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [maintenance, setMaintenance] = useState<Maintenance>({ active: false });
  const [panelLoading, setPanelLoading] = useState(false);

  const notify = useCallback((message: string) => setToast(message), []);
  const playSound = (sound: 'gift' | 'success') => playShopSound(sound);
  const loadCatalog = useCallback(async (token: string) => {
    const response = await fetch('/api/shop/catalog', { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'include' });
    if (response.status === 401) throw new Error('unauthorized');
    if (!response.ok) throw new Error('catalog');
    const data: { products?: Product[]; balance?: number; campaign?: Campaign | null; maintenance?: Maintenance; user?: User; guild?: GuildInfo; botAvatarUrl?: string; bot?: BotProfile; vipPurchaseUrl?: string } = await response.json();
    setProducts(prepareCatalog(Array.isArray(data.products) ? data.products : demoProducts));
    setBalance(Number(data.balance || 0));
    setCampaign(data.campaign || null);
    setMaintenance(data.maintenance || { active: false });
    setVipPurchaseUrl(String(data.vipPurchaseUrl || ''));
    if (data.user) setUser(data.user);
    if (data.guild) setGuild(data.guild);
    const botAvatar = botAvatarFrom(data);
    if (botAvatar) setBotAvatarUrl(botAvatar);
    setDemoMode(false);
    setLoading(false);
  }, []);

  useEffect(() => { if (session) safeSet('fr_shop_session', session); }, [session]);
  useEffect(() => {
    let cancelled = false;
    async function setupActivity() {
      if (!activityMode) { setLoading(false); return; }
      try {
        const configResponse = await fetch('/api/shop/activity-config', { credentials: 'include' });
        const config = await configResponse.json().catch(() => ({})) as { clientId?: string };
        const clientId = String(config.clientId || clientIdFromEnv || '');
        if (!clientId) throw new Error('discord_client_id_missing');
        const sdk = new DiscordSDK(clientId);
        await Promise.race([sdk.ready(), new Promise((_, reject) => window.setTimeout(() => reject(new Error('discord_sdk_ready_timeout')), 12000))]);
        const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify', 'guilds', 'applications.commands'] });
        const response = await fetch('/api/shop/auth/activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
        const data = await response.json().catch(() => ({})) as { access_token?: string; session?: string; user?: User; guild?: GuildInfo; botAvatarUrl?: string; bot?: BotProfile; message?: string; error?: string };
        if (data.user && !cancelled) setUser(data.user);
        if (!response.ok || !data.access_token || !data.session) {
          if (data.error === 'no_shop_guild') {
            safeRemove('fr_shop_session');
            if (!cancelled) {
              setSession('');
              setBalance(0);
            }
          }
          throw new Error(data.message || data.error || 'activity_auth');
        }
        await sdk.commands.authenticate({ access_token: data.access_token });
        if (cancelled) return;
        safeSet('fr_shop_session', data.session);
        setSession(data.session);
        if (data.user) setUser(data.user);
        if (data.guild) setGuild(data.guild);
        const botAvatar = botAvatarFrom(data);
        if (botAvatar) setBotAvatarUrl(botAvatar);
        setActivityError('');
        await loadCatalog(data.session);
      } catch (error) {
        console.error('FR Activity initialization failed', error);
        if (!cancelled) { setLoading(false); setActivityError(error instanceof Error ? error.message : 'Discord oturumu başlatılamadı.'); }
      }
    }
    void setupActivity();
    return () => { cancelled = true; };
  }, [loadCatalog]);
  useEffect(() => {
    if (activityMode) return;
    let cancelled = false;
    (async () => {
      try { await loadCatalog(session); }
      catch (error) {
        if (cancelled) return;
        setLoading(false);
        setDemoMode(true);
        if (error instanceof Error && error.message === 'unauthorized') {
          try {
            const next = `${window.location.pathname}${window.location.search}`;
            const response = await fetch(`/api/shop/auth/discord?next=${encodeURIComponent(next)}`, { credentials: 'include' });
            if (response.redirected) window.location.href = response.url;
          } catch { /* Preview remains local when auth is offline. */ }
        }
      }
    })();
    return () => { cancelled = true; };
  }, [session, loadCatalog]);

  const categories = useMemo(() => ['Tümü', ...Array.from(new Set(products.map((product) => product.category)))], [products]);
  const visible = useMemo(() => products.filter((product) =>
    (category === 'Tümü' || product.category === category) &&
    product.name.toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr')),
  ), [products, category, query]);
  const visibleSupportTickets = supportInboxMode === 'team' ? teamTickets : tickets;
  const activeTicket = visibleSupportTickets.find((ticket) => ticket.id === selectedTicketId);
  const canReplyToActiveTicket = activeTicket
    ? supportInboxMode === 'team'
      ? activeTicket.status === 'acik' || activeTicket.status === 'kilitli' || (supportIsOwner && activeTicket.status === 'frarda-bekliyor')
      : activeTicket.status === 'bekliyor' || activeTicket.status === 'acik'
    : false;
  const serverIconHash = guild?.icon || '';
  const serverIconFromHash = guild?.id && serverIconHash
    ? `https://cdn.discordapp.com/icons/${guild.id}/${serverIconHash}.${serverIconHash.startsWith('a_') ? 'gif' : 'png'}?size=128`
    : '';
  const serverIconUrl = guild?.iconUrl || guild?.icon_url || serverIconFromHash || '/assets/server-logo.gif';
  const chooseView = (view: View) => { setActiveView(view); if (view === 'shop') window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const scrollToProducts = () => { setActiveView('shop'); setCategory('Tümü'); document.querySelector('#catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const dismissInfo = () => { setInfoOpen(false); safeSet('fr_shop_info_dismissed', '1'); };

  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(''), 3600); return () => window.clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (!session || activeView === 'shop' || activeView === 'games') { setPanelLoading(false); return; }
    let alive = true;
    const headers = { Authorization: `Bearer ${session}` };
    const path = activeView === 'orders' ? '/api/shop/orders' : activeView === 'coins' ? '/api/shop/coin-history' : '/api/shop/support';
    const loadPanel = async () => {
      setPanelLoading(true);
      try {
        const response = await fetch(path, { headers, credentials: 'include' });
        if (!response.ok) return;
        const data = await response.json() as {
          orders?: Order[];
          entries?: CoinEntry[];
          tickets?: SupportTicket[];
          teamTickets?: SupportTicket[];
          teamAccess?: boolean;
          isFrArdaOwner?: boolean;
        };
        if (!alive) return;
        if (activeView === 'orders') setOrders(data.orders || []);
        if (activeView === 'coins') setCoinHistory(data.entries || []);
        if (activeView === 'support') {
          const next = data.tickets || [];
          const team = data.teamTickets || [];
          const requestedTicketId = new URLSearchParams(window.location.search).get('supportTicket');
          setTickets(next);
          setTeamTickets(team);
          setSupportTeamAccess(Boolean(data.teamAccess));
          setSupportIsOwner(Boolean(data.isFrArdaOwner));
          if (!data.teamAccess) setSupportInboxMode('my');
          if (requestedTicketId && team.some((ticket) => ticket.id === requestedTicketId)) {
            setSupportInboxMode('team');
            setSelectedTicketId(requestedTicketId);
          } else if (requestedTicketId && next.some((ticket) => ticket.id === requestedTicketId)) {
            setSupportInboxMode('my');
            setSelectedTicketId(requestedTicketId);
          } else if (data.teamAccess && !next.length) {
            setSupportInboxMode('team');
            setSelectedTicketId((current) => current || team[0]?.id || '');
          } else {
            setSelectedTicketId((current) => current || next[0]?.id || '');
          }
        }
      } catch { /* Keep the panel available with an explanatory state. */ }
      finally { if (alive) setPanelLoading(false); }
    };
    void loadPanel();
    if (activeView !== 'support') return () => { alive = false; };
    const interval = window.setInterval(async () => {
      try {
        const response = await fetch('/api/shop/support', { headers, credentials: 'include' });
        if (response.ok) {
          const data = await response.json() as {
            tickets?: SupportTicket[];
            teamTickets?: SupportTicket[];
            teamAccess?: boolean;
            isFrArdaOwner?: boolean;
          };
          if (alive) {
            setTickets(data.tickets || []);
            setTeamTickets(data.teamTickets || []);
            setSupportTeamAccess(Boolean(data.teamAccess));
            setSupportIsOwner(Boolean(data.isFrArdaOwner));
            if (!data.teamAccess) setSupportInboxMode('my');
          }
        }
      } catch { /* Polling can recover on the next cycle. */ }
    }, 5000);
    return () => { alive = false; window.clearInterval(interval); };
  }, [activeView, session]);
  useEffect(() => {
    if (!session) return;
    const interval = window.setInterval(async () => {
      try {
        const response = await fetch('/api/shop/catalog', { headers: { Authorization: `Bearer ${session}` }, credentials: 'include' });
        if (!response.ok) return;
        const data = await response.json() as { products?: Product[]; balance?: number; maintenance?: Maintenance; vipPurchaseUrl?: string };
        setMaintenance(data.maintenance || { active: false });
        if (Array.isArray(data.products)) setProducts(prepareCatalog(data.products));
        if (typeof data.balance === 'number') setBalance(data.balance);
        setVipPurchaseUrl(String(data.vipPurchaseUrl || ''));
      } catch { /* Retain last known state while the endpoint is unavailable. */ }
    }, 8000);
    return () => window.clearInterval(interval);
  }, [session]);

  useEffect(() => {
    const search = giftMemberQuery.trim();
    if (!giftProduct || !session || giftRecipient || search.length < 2) {
      setGiftMembers([]);
      setGiftMembersLoading(false);
      setGiftMemberSearchError('');
      return;
    }
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setGiftMembersLoading(true);
      setGiftMemberSearchError('');
      try {
        const response = await fetch(`/api/shop/members?query=${encodeURIComponent(search)}`, {
          headers: { Authorization: `Bearer ${session}` },
          credentials: 'include',
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({})) as { members?: GuildMember[] };
        if (!response.ok) throw new Error('member_search_unavailable');
        if (active) setGiftMembers(Array.isArray(data.members) ? data.members : []);
      } catch (error) {
        if (active && !(error instanceof DOMException && error.name === 'AbortError')) {
          setGiftMembers([]);
          setGiftMemberSearchError('Sunucu üyeleri şu anda getirilemiyor.');
        }
      } finally {
        if (active) setGiftMembersLoading(false);
      }
    }, 240);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [giftProduct, session, giftRecipient, giftMemberQuery]);

  const buy = async () => {
    if (!selected) return;
    if (maintenance.active) { notify('Mağaza bakımda. Satın alma işlemleri geçici olarak kapalı.'); return; }
    if (!session) { notify('Discord oturumun henüz hazır değil.'); return; }
    if (balance < selected.price) { notify('Bu ürün için yeterli coin bakiyen yok.'); return; }
    if (selected.id === 'special-role' && specialDescription.trim().length < 5) { notify('Özel rol isteğin için kısa bir açıklama yaz.'); return; }
    primeShopSound();
    try {
      const response = await fetch('/api/shop/purchase', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` }, credentials: 'include',
        body: JSON.stringify({ productId: selected.id, description: selected.id === 'special-role' ? specialDescription.trim() : undefined }),
      });
      const data = await response.json().catch(() => ({})) as { balance?: number; error?: string; supportTicketCreated?: boolean; supportOwnerNotified?: boolean };
      if (!response.ok) throw new Error(data.error || 'purchase');
      setBalance(Number(data.balance ?? balance - selected.price));
      setSelected(null); setSpecialDescription('');
      playSound('success');
      if (selected.id === 'special-role' && data.supportTicketCreated === false) notify('Siparişin oluşturuldu ancak açıklaman destek kaydına kaydedilemedi. Destek Merkezi üzerinden mesaj gönder.');
      else if (selected.id === 'special-role' && data.supportOwnerNotified === false) notify('Siparişin ve destek kaydın oluşturuldu; FrArda’ya DM bildirimi gönderilemedi.');
      else notify('Sipariş oluşturuldu. Coin bakiyen güncellendi.');
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      notify(reason === 'insufficient_balance' ? 'Yeterli coin bakiyen yok.' : reason === 'role_already_owned' ? 'Bu rolü daha önce satın aldın.' : reason === 'out_of_stock' ? 'Bu ürün stokta kalmadı.' : reason === 'special_role_description_required' ? 'Özel rol açıklaması en az 5 karakter olmalı.' : 'Sipariş oluşturulamadı. Sunucu yanıt vermedi; herhangi bir ödeme alınmadı.');
    }
  };
  const submitGift = async () => {
    if (!giftProduct) return;
    const recipientId = giftRecipient?.id ?? '';
    if (!session) { notify('Hediye siparişi için Discord bağlantısı gerekli.'); return; }
    if (!recipientId) { notify('Hediye alıcısını sunucu üyeleri arasından seç.'); return; }
    if (recipientId === String(user.id || '')) { notify('Kendine hediye gönderemezsin.'); return; }
    if (balance < giftProduct.price) { notify('Bu hediye için yeterli coin bakiyen yok.'); return; }
    if (giftProduct.id === 'special-role' && giftSpecialDescription.trim().length < 5) { notify('Özel rol hediyesi için kısa bir açıklama yaz.'); return; }
    if (maintenance.active) { notify('Mağaza bakımda. Hediye siparişleri geçici olarak kapalı.'); return; }
    primeShopSound();
    setGiftSubmitting(true);
    try {
      const response = await fetch('/api/shop/gift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
        credentials: 'include',
        body: JSON.stringify({
          productId: giftProduct.id,
          recipientId,
          description: giftProduct.id === 'special-role' ? giftSpecialDescription.trim() : undefined,
        }),
      });
      const data = await response.json().catch(() => ({})) as { balance?: number; error?: string; supportTicketCreated?: boolean; supportOwnerNotified?: boolean };
      if (!response.ok) throw new Error(data.error || 'gift_order_failed');
      setBalance(Number(data.balance ?? balance - giftProduct.price));
      setGiftProduct(null);
      setGiftRecipient(null);
      setGiftMemberQuery('');
      setGiftSpecialDescription('');
      playSound('success');
      if (giftProduct.id === 'special-role' && data.supportTicketCreated === false) notify('Hediye siparişin oluşturuldu ancak açıklama destek kaydına kaydedilemedi. Destek Merkezi üzerinden mesaj gönder.');
      else if (giftProduct.id === 'special-role' && data.supportOwnerNotified === false) notify('Hediye siparişin ve destek kaydın oluşturuldu; FrArda’ya DM bildirimi gönderilemedi.');
      else notify('Hediye siparişin yönetici onayına iletildi; teslimat manuel yapılacak.');
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      notify(reason === 'insufficient_balance' ? 'Yeterli coin bakiyen yok.' : reason === 'recipient_not_in_server' ? 'Seçilen kişi artık sunucuda değil; başka bir üye seç.' : reason === 'recipient_validation_unavailable' ? 'Alıcının sunucu üyeliği doğrulanamadı. Biraz sonra tekrar dene.' : reason === 'invalid_recipient_id' ? 'Seçilen sunucu üyesi geçersiz.' : reason === 'gift_self_not_allowed' ? 'Kendine hediye gönderemezsin.' : reason === 'out_of_stock' ? 'Bu ürün stokta kalmadı.' : reason === 'special_role_description_required' ? 'Özel rol açıklaması en az 5 karakter olmalı.' : 'Hediye siparişi oluşturulamadı. Siparişlerim bölümünü kontrol et.');
    } finally {
      setGiftSubmitting(false);
    }
  };
  const createTicket = async () => {
    if (!session) { notify('Destek talebi açmak için Discord bağlantısı gerekli.'); return; }
    if (supportCreating) return;
    if (supportSubject.trim().length < 5) { notify('Destek konusu en az 5 karakter olmalı.'); return; }
    setSupportCreating(true);
    try {
      const response = await fetch('/api/shop/support', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` }, credentials: 'include', body: JSON.stringify({ subject: supportSubject }) });
      const data = await response.json().catch(() => ({})) as { ticket?: SupportTicket; existing?: boolean; aiReplySaved?: boolean; supportTeamNotified?: boolean; supportTeamNotificationPending?: boolean; aiReplyPending?: boolean; supportNotificationCount?: number; error?: string };
      if (!response.ok) throw new Error(data.error || 'request_failed');
      setSupportSubject('');
      if (data.ticket) {
        setTickets((current) => [data.ticket!, ...current.filter((ticket) => ticket.id !== data.ticket!.id)]);
        setSelectedTicketId(data.ticket.id);
      }
      if (data.existing) notify('Mevcut destek konuşman açıldı. Yeni bir talep oluşturulmadı.');
      else if (data.aiReplySaved === false) notify('Destek talebin kaydedildi; otomatik yanıt kaydedilemedi. Destek ekibi konuşmanı görebilir.');
      else if (data.supportTeamNotificationPending) notify('Destek talebin açıldı. Destek ekibine DM bildirimi gönderiliyor; yanıtları bu konuşmada görebilirsin.');
      else if (data.supportTeamNotified === false) notify('Destek talebin açıldı; destek ekibine DM bildirimi gönderilemedi.');
      else notify('Destek talebin açıldı. Destek ekibine bildirim gönderildi; yanıtları bu konuşmada görebilirsin.');
      setActiveView('support');
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      notify(reason === 'support_ticket_save_failed' || reason === 'support_initial_message_failed'
        ? 'Destek talebi kaydedilemedi. Veritabanı bağlantısını kontrol edip tekrar dene.'
        : 'Destek talebi oluşturulamadı. Sunucu yanıt vermedi.');
    } finally {
      setSupportCreating(false);
    }
  };
  const sendSupportMessage = async (ticketId: string, messageOverride?: string) => {
    if (!session) { notify('Mesaj göndermek için Discord bağlantısı gerekli.'); return; }
    const body = (messageOverride ?? supportMessage).trim();
    if (!body || supportSending) return;
    setSupportSending(true);
    try {
      const endpoint = supportInboxMode === 'team'
        ? `/api/shop/support/${encodeURIComponent(ticketId)}/team/messages`
        : `/api/shop/support/${encodeURIComponent(ticketId)}/messages`;
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` }, credentials: 'include', body: JSON.stringify({ body }) });
      const data = await response.json().catch(() => ({})) as { ticket?: SupportTicket; error?: string; aiReplySaved?: boolean; ticketClosed?: boolean };
      if (!response.ok) throw new Error(data.error || 'send_failed');
      if (data.ticket) {
        setTickets((current) => current.map((ticket) => ticket.id === ticketId ? data.ticket! : ticket));
        setTeamTickets((current) => current.map((ticket) => ticket.id === ticketId ? data.ticket! : ticket));
      }
      setSupportMessage('');
      notify(supportInboxMode === 'team' ? 'Yanıtın müşteriye gönderildi.' : data.ticketClosed ? 'Talebin isteğin üzerine kapatıldı.' : data.aiReplySaved === false ? 'Mesajın kaydedildi ancak otomatik yanıt kaydedilemedi; destek ekibi konuşmanı görebilir.' : 'Mesajın gönderildi; yapay zekâ yanıtı ve destek ekibi bu konuşmada görünür.');
    } catch (error) {
      const message = error instanceof Error && error.message === 'ticket_locked_for_customer'
        ? 'Talep destek ekibinde veya kilitli; yeni mesaj gönderemezsin.'
        : 'Mesaj gönderilemedi veya talep kapalı. Mesaj kaydedilmedi.';
      notify(message);
    }
    finally { setSupportSending(false); }
  };
  const escalateSupportTicket = async (ticketId: string) => {
    if (!session || supportSending) return;
    setSupportSending(true);
    try {
      const response = await fetch(`/api/shop/support/${encodeURIComponent(ticketId)}/escalate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session}` },
        credentials: 'include',
      });
      const data = await response.json().catch(() => ({})) as { ticket?: SupportTicket; error?: string };
      if (!response.ok || !data.ticket) throw new Error(data.error || 'escalation_failed');
      setTickets((current) => current.map((ticket) => ticket.id === ticketId ? data.ticket! : ticket));
      notify('Talebin destek ekibine iletildi. Ekip inceleyene kadar yeni mesaj gönderemezsin.');
    } catch {
      notify('Talep destek ekibine aktarılamadı. Biraz sonra tekrar dene.');
    } finally {
      setSupportSending(false);
    }
  };
  const performTeamAction = async (ticketId: string, action: 'claim' | 'lock' | 'unlock' | 'close' | 'escalate') => {
    if (!session || supportSending) return;
    setSupportSending(true);
    try {
      const response = await fetch(`/api/shop/support/${encodeURIComponent(ticketId)}/team/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session}` },
        credentials: 'include',
      });
      const data = await response.json().catch(() => ({})) as { ticket?: SupportTicket; error?: string; notificationSent?: boolean };
      if (!response.ok || !data.ticket) throw new Error(data.error || 'support_action_failed');
      setTeamTickets((current) => current.map((ticket) => ticket.id === ticketId ? data.ticket! : ticket));
      setTickets((current) => current.map((ticket) => ticket.id === ticketId ? data.ticket! : ticket));
      if (action === 'escalate' && !data.notificationSent) {
        notify('Talep FrArda’ya aktarıldı ancak DM bildirimi gönderilemedi.');
      } else {
        const labels = { claim: 'Talep üzerine alındı.', lock: 'Talep müşteriye kilitlendi.', unlock: 'Talep yeniden açıldı.', close: 'Talep kapatıldı.', escalate: 'Talep FrArda’ya iletildi.' };
        notify(labels[action]);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      notify(reason === 'ticket_escalated_to_owner'
        ? 'Bu talep FrArda’ya iletildi; yalnızca FrArda işlem yapabilir.'
        : 'İşlem tamamlanamadı. Talep durumu değişmiş olabilir; liste yenilenecek.');
    } finally {
      setSupportSending(false);
    }
  };

  const navItems: { id: View; title: string; Icon: typeof ShoppingBag }[] = [
    { id: 'shop', title: 'Mağaza', Icon: ShoppingBag }, { id: 'games', title: 'Oyunlar', Icon: Gamepad2 }, { id: 'orders', title: 'Siparişlerim', Icon: Package },
    { id: 'coins', title: 'Coin Geçmişi', Icon: Coins }, { id: 'support', title: 'Destek Merkezi', Icon: MessageCircle },
  ];
  const heading = activeView === 'orders' ? ['Hesabın', 'Siparişlerim'] : activeView === 'coins' ? ['Hesabın', 'Coin geçmişi'] : activeView === 'support' ? ['FrFamily Shop Destek', 'Destek merkezi'] : ['', ''];
  const selectedDiscountPercent = selected ? productDiscountPercent(selected, campaign) : 0;
  const serverBrandName = guild?.name && guild.name !== 'Discord Sunucusu' ? guild.name : 'FR FAMILY';

  return <main className="app-shell">
    <div className="ambient ambient-a" /><div className="ambient ambient-b" />
    <aside className="sidebar">
      <div className="sidebar-brand">
        <BrandMark imageUrl={serverIconUrl} className="server-brand-mark" />
        <div><strong>{serverBrandName}</strong><small>FrFamily Shop</small></div>
      </div>
      <span className="sidebar-kicker">MENÜ</span>
      <nav className="side-links" aria-label="Ana menü">
        {navItems.map(({ id, title, Icon }) => <button data-testid={`nav-${id}`} className={`side-link ${activeView === id ? 'selected' : ''}`} key={id} onClick={() => chooseView(id)}><Icon size={17} strokeWidth={1.8} /><span>{title}</span>{activeView === id && <ChevronRight size={15} />}</button>)}
      </nav>
      {activeView === 'games' && <div className="side-categories games-side-note"><span className="sidebar-kicker">OYUN MERKEZİ</span><small>Oyunları ana oyun menüsünden seçebilirsin.</small></div>}
      {activeView === 'shop' && <div className="side-categories">
        <span className="sidebar-kicker">KATEGORİLER</span>
        {categories.map((item) => <button key={item} className={`category-link ${category === item ? 'active' : ''}`} onClick={() => setCategory(item)}><span className="category-dot" />{item}<small>{item === 'Tümü' ? products.length : products.filter((product) => product.category === item).length}</small></button>)}
      </div>}
      <div className="sidebar-status"><span className="status-led" /><div><b>Sistem durumu</b><small>{demoMode ? 'Önizleme modu' : 'Mağaza ve ödeme sistemi aktif.'}</small></div></div>
    </aside>

    <div className="main-column">
      <header className="topbar">
        <div className="mobile-server"><BrandMark imageUrl={serverIconUrl} className="server-brand-mark" /><div><strong>{serverBrandName}</strong><small>FrFamily Shop</small></div></div>
        <div className="shop-identity"><img className="shop-logo-gif" src="/assets/frfamily-shop-logo.gif" alt="FrFamily Shop" /><div><strong>FrFamily Shop</strong><small>Mağaza</small></div><span className="mobile-shop-balance"><CoinToken /><b>{balance.toLocaleString('tr-TR')}</b><small>COIN</small></span></div>
        <div className="topbar-right">
          {user.id ? <div className="user-chip">
            <UserAvatar user={user} />
            <span className="user-copy"><b>{user.name}</b><small>{user.tag}</small></span>
          </div> : <div className="user-chip guest-chip"><span className="user-initials">FR</span><span className="user-copy"><b>Discord</b><small>{activityMode ? 'Bağlantı bekleniyor' : 'Önizleme'}</small></span></div>}
          <div className="balance-chip"><CoinToken /><b>{balance.toLocaleString('tr-TR')}</b><small>COIN</small></div>
        </div>
      </header>

      {demoMode && <div className="preview-notice" role="status"><span><CircleHelp size={16} /></span><div><b>Mağaza önizlemesi</b><small>Shop API şu anda bağlı değil. Gösterilen katalog demo ürünleridir; satın alma ve destek işlemleri sunucu yanıtı olmadan tamamlanmaz.</small></div><span className="preview-tag">PREVIEW</span></div>}
      {activityError && <div className="activity-notice"><CircleHelp size={17} /><div><b>Discord bağlantısı kurulamadı</b><small>{activityError}</small></div></div>}

      {activeView === 'games' ? <GamesHub /> : activeView === 'shop' ? <>
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">FrFamily Shop</p>
            <h1>FrFamily dünyasını <em>keşfet.</em></h1>
            <p className="hero-description">Dijital ödülleri keşfet. Coin bakiyeni kullan, siparişlerini ve destek taleplerini tek yerden yönet.</p>
            <div className="hero-actions"><button className="button-primary start-shopping-button" data-testid="start-shopping" onClick={scrollToProducts}><span>Ürünleri keşfet</span></button><button className="button-soft" data-testid="how-it-works" onClick={() => setInfoOpen(true)}><CircleHelp size={16} /> Ekonomi rehberi</button></div>
            <div className="hero-metrics"><span><LayoutGrid size={16} /><b>{products.length}</b> ürün</span><i /><span><Clock3 size={16} /><b>7/24</b> erişim</span><i /><span><BadgeCheck size={16} /><b>{session ? '100%' : 'Discord'}</b> {session ? 'hesap bağlı' : 'ile bağlantı'}</span></div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-art-halo" /><div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
            <div className="hero-crest"><BrandMark imageUrl={serverIconUrl} /></div>
            <div className="balance-float"><small>BAKİYEN</small><strong>{balance.toLocaleString('tr-TR')}</strong><span><CoinToken small /> Coin</span><i /></div>
          </div>
        </section>
        <section className="catalog-section" id="catalog">
          <div className="catalog-toolbar">
            <div className="category-tabs" role="tablist" aria-label="Ürün kategorileri">{categories.map((item) => <button role="tab" aria-selected={category === item} data-testid={`category-${item}`} className={category === item ? 'tab active' : 'tab'} key={item} onClick={() => setCategory(item)}>{item}<span>{item === 'Tümü' ? products.length : products.filter((product) => product.category === item).length}</span></button>)}</div>
            <label className="search-field"><Search size={17} /><input data-testid="product-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Ürün ara..." aria-label="Ürün ara" />{query && <button data-testid="clear-search" aria-label="Aramayı temizle" onClick={() => setQuery('')}><X size={15} /></button>}</label>
          </div>
          {campaign && <div className="campaign-banner"><span className="campaign-symbol"><Percent size={17} strokeWidth={2.5} /></span><div><b><i /> Kampanya aktif</b><small>Mağazada %{campaign.discount} indirim var; indirimli coin fiyatları ürün kartlarında gösteriliyor.</small></div>{campaign.expiresAt && <time>{new Date(campaign.expiresAt).toLocaleDateString('tr-TR')} tarihine kadar</time>}</div>}
          {maintenance.active && <div className="maintenance-inline"><LockKeyhole size={18} /><div><b>Mağaza bakımda</b><small>{maintenance.message || 'Sipariş işlemleri geçici olarak kullanılamıyor.'}</small></div></div>}
          <div className="section-head"><div><p className="eyebrow">MAĞAZAYI KEŞFET</p><h2>Senin için seçtiklerimiz</h2><p>FR Family dünyasında tarzına uygun bir şey mutlaka var.</p></div><div className={`connection-state ${session ? 'is-connected' : ''}`}><span />{loading ? 'Bağlanıyor' : session ? 'Discord hesabına bağlı' : demoMode ? 'Demo katalog' : 'Discord bağlantısı bekleniyor'}</div></div>
          <div className="product-grid">
            {loading ? Array.from({ length: 8 }, (_, index) => <div className="skeleton-card" key={index}><span /><i /><b /><small /></div>) :
              visible.map((product, index) => {
                const discountPercent = productDiscountPercent(product, campaign);
                return <article className={`product-card ${product.featured ? 'featured' : ''} ${discountPercent ? 'on-sale' : ''}`} key={product.id} style={{ animationDelay: `${Math.min(index * 35, 240)}ms` }}>
                  <div className="product-card-top"><ProductArt product={product} /><div className="product-card-flags">{product.featured && <span className="featured-badge"><Crown size={11} strokeWidth={2.4} /> ÖNE ÇIKAN</span>}{discountPercent > 0 && <span className="sale-badge">-%{discountPercent} İNDİRİM</span>}<span className="stock-dot">{product.stock != null ? product.stock > 0 ? `${product.stock} stok` : 'Tükendi' : 'Dijital ürün'}</span></div></div>
                  <div className="product-copy"><span className="product-category">{product.category}</span><h3>{product.name}</h3><p>{product.description}</p></div>
                  <div className="product-bottom">
                    <div className="product-price"><small>{discountPercent > 0 ? 'İNDİRİMLİ FİYAT' : 'FİYAT'}</small>{discountPercent > 0 && <s>{money(product.originalPrice ?? product.price)}</s>}<strong className={discountPercent > 0 ? 'sale-price' : ''}>{money(product.price)}</strong></div>
                    <div className="product-actions">
                      <button className="gift-button" data-testid={`gift-product-${product.id}`} disabled={product.stock != null && product.stock < 1} onClick={() => { setGiftProduct(product); setGiftRecipient(null); setGiftMemberQuery(''); setGiftMembers([]); setGiftMemberSearchError(''); setGiftSpecialDescription(''); playSound('gift'); }}><Gift size={15} /><span>Hediye et</span></button>
                      <button className="product-details-button" data-testid={`product-details-${product.id}`} disabled={product.stock != null && product.stock < 1} onClick={() => setSelected(product)}>{product.stock != null && product.stock < 1 ? 'Stok yok' : 'İncele'}<ArrowUpRight size={15} /></button>
                    </div>
                  </div>
                </article>;
              })}
            {!loading && visible.length === 0 && <div className="empty-catalog"><span><Search size={24} /></span><h3>Burada ürün bulunamadı</h3><p>Aramana uyan bir ürün göremedik. Başka bir kelime dene.</p><button className="button-soft" onClick={() => { setQuery(''); setCategory('Tümü'); }}>Filtreleri temizle</button></div>}
          </div>
          <div className="benefit-strip"><div><span><ShieldCheck size={19} /></span><p><b>Güvenli ödeme</b><small>Her işlem sunucu tarafından doğrulanır.</small></p></div><div><span><Package size={19} /></span><p><b>Kontrollü teslimat</b><small>Siparişler yönetici onayına iletilir.</small></p></div><div><span><Headphones size={19} /></span><p><b>İnsan desteği</b><small>Bir sorun varsa destek ekibine yaz.</small></p></div></div>
        </section>
      </> : <section className="account-view">
        <div className="account-heading"><p className="eyebrow">{heading[0]}</p><h1>{heading[1]}</h1><p>{activeView === 'orders' ? 'Mağaza üzerinden verdiğin siparişlerin durumu.' : activeView === 'coins' ? 'Coin bakiyendeki tüm hareketler.' : 'Destek ekibimizle yaptığın konuşmalar.'}</p></div>
        {!session ? <div className="account-locked"><span><LockKeyhole size={22} /></span><h2>Discord bağlantısı gerekli</h2><p>Hesap bilgilerin ve geçmişin ancak Discord oturumun doğrulandığında görüntülenir. Bu önizlemede hesap verisi uydurulmaz.</p><button className="button-primary" onClick={() => notify('Discord OAuth, /api/shop/auth/discord endpointi kullanıma açıldığında etkinleşir.')}>Discord ile devam et <ArrowRight size={16} /></button></div> :
            activeView === 'orders' ? <div className="history-list">{panelLoading ? <LoadingRows /> : orders.length ? orders.map((order) => <article className="history-row" key={order.id}><span className="history-icon"><ShoppingBag size={18} /></span><div className="history-main"><b>{order.product}</b><small>{order.id} <i>·</i> {dateText(order.createdAt)}</small>{order.giftRecipientId && <small className="gift-order-label">🎁 Hediye edilen: {order.giftRecipientName || 'Sunucu üyesi'}</small>}{order.status === 'devam-ediyor' && <small className="order-deadline-note">En geç {order.deliveryDeadlineAt ? dateText(order.deliveryDeadlineAt) : '2 iş günü içinde'} teslim edilir. Hafta sonları iş günü sayılmaz; süre aşılırsa Coin iade edilir.</small>}</div><div className="history-value"><strong>{money(order.price)}</strong><small className={`order-status ${order.status}`}>{order.status === 'tamamlandi' ? 'Tamamlandı' : order.status === 'iptal' ? order.cancelReason === 'delivery_timeout' ? 'Süre doldu · iade' : 'İptal edildi · iade' : 'İşlemde'}</small></div></article>) : <EmptyState title="Henüz sipariş yok" description="İlk siparişin burada görünecek." Icon={Package} />}</div> :
            activeView === 'coins' ? <div className="history-list">{panelLoading ? <LoadingRows /> : coinHistory.length ? coinHistory.map((entry) => <article className="history-row" key={entry.id}><span className="history-icon"><CoinToken /></span><div className="history-main"><b>{entry.reason}</b><small>{dateText(entry.createdAt)}</small></div><div className="history-value"><strong className={entry.amount > 0 ? 'positive' : 'negative'}>{entry.amount > 0 ? '+' : ''}{entry.amount.toLocaleString('tr-TR')} Coin</strong><small>Bakiye: {entry.balance.toLocaleString('tr-TR')}</small></div></article>) : <EmptyState title="Coin hareketi bulunamadı" description="Bakiye hareketlerin oluştuğunda burada listelenecek." Icon={Coins} />}</div> :
              <div className="support-layout">
                <aside className="ticket-panel">
                  <div className="ticket-panel-head">
                    <div><span className="eyebrow">{supportInboxMode === 'team' ? 'DESTEK EKİBİ' : 'DESTEK MERKEZİ'}</span><h2>{supportInboxMode === 'team' ? 'Ekip kuyruğu' : 'Destek taleplerim'}</h2></div>
                    {supportInboxMode === 'my' && <button data-testid="new-ticket" aria-label="Yeni destek talebi" onClick={() => { setSupportSubject(''); setSelectedTicketId('new'); }}><Ticket size={17} /></button>}
                  </div>
                  {supportTeamAccess && <div className="support-inbox-switch" role="tablist" aria-label="Destek kutusu">
                    <button type="button" role="tab" aria-selected={supportInboxMode === 'my'} className={supportInboxMode === 'my' ? 'active' : ''} onClick={() => { setSupportInboxMode('my'); setSelectedTicketId(tickets[0]?.id || ''); }}>Taleplerim</button>
                    <button type="button" role="tab" aria-selected={supportInboxMode === 'team'} className={supportInboxMode === 'team' ? 'active' : ''} onClick={() => { setSupportInboxMode('team'); setSelectedTicketId(teamTickets[0]?.id || ''); }}>Ekip kuyruğu <span>{teamTickets.filter((ticket) => ticket.status === 'ekip-bekliyor' || ticket.status === 'frarda-bekliyor').length}</span></button>
                  </div>}
                  {supportInboxMode === 'my' && <button className="new-ticket-cta" onClick={() => { setSupportSubject(''); setSelectedTicketId('new'); }}><span>+</span> Yeni destek talebi</button>}
                  {visibleSupportTickets.map((ticket) => <button key={ticket.id} className={`ticket-item ${selectedTicketId === ticket.id ? 'active' : ''}`} onClick={() => setSelectedTicketId(ticket.id)}>
                    <span className="ticket-mark">FR</span><span><b>{ticket.subject}</b><small>{supportInboxMode === 'team' ? `${ticket.username || 'Müşteri'} · ` : ''}{ticket.messages?.length || 0} mesaj <i>·</i> {supportStatusLabel(ticket.status)}</small></span><ChevronRight size={15} />
                  </button>)}
                  {!visibleSupportTickets.length && <p className="ticket-empty">{supportInboxMode === 'team' ? 'Ekip kuyruğunda bekleyen talep yok.' : 'Henüz destek talebin yok.'}</p>}
                </aside>
                <div className="support-conversation">
                  {supportInboxMode === 'my' && (selectedTicketId === 'new' || (!activeTicket && !tickets.length))
                    ? <div className="new-conversation"><div className="conversation-mark"><MessageCircle size={24} /></div><span className="eyebrow">FrFamily Shop Destek</span><h2>Nasıl yardımcı olabiliriz?</h2><p>Talebin oluşturulduğunda destek ekibine Discord üzerinden bildirim gönderilir. Yapay zekâ da mağaza ve sipariş bilgilerine göre ilk yanıtı hazırlayabilir.</p><label className="field-label" htmlFor="support-subject">Konu başlığı</label><input id="support-subject" data-testid="support-subject" value={supportSubject} onChange={(event) => setSupportSubject(event.target.value)} placeholder="Örn. Siparişim teslim edilmedi" /><button className="button-primary" data-testid="create-ticket" disabled={supportCreating} onClick={() => void createTicket()}>{supportCreating ? 'Talep oluşturuluyor…' : 'Destek talebi oluştur'} <ArrowRight size={16} /></button></div>
                    : activeTicket ? <>
                      <div className="conversation-header">
                        <div><span className="ticket-mark">FR</span><div><b>{activeTicket.subject}</b><small>{supportInboxMode === 'team' ? `${activeTicket.username || 'Müşteri'} · ${activeTicket.id}` : `${activeTicket.id} · Yapay zekâ ve destek ekibiyle özel konuşma`}</small></div></div>
                        <span className={`ticket-status ${activeTicket.status}`}>{supportStatusLabel(activeTicket.status)}</span>
                      </div>
                      {supportInboxMode === 'my' && canReplyToActiveTicket && <div className="support-suggestions"><div><b>Hazır sorular</b><span>İsteğe bağlı; kendi mesajını da yazabilirsin.</span></div><div className="support-suggestion-list">{SUPPORT_QUICK_QUESTIONS.map((question) => <button key={question} type="button" disabled={supportSending} onClick={() => void sendSupportMessage(activeTicket.id, question)}>{question}</button>)}</div></div>}
                      {supportInboxMode === 'team' && activeTicket.status !== 'kapali' && <div className="support-team-actions">
                        {(activeTicket.status === 'ekip-bekliyor' || supportIsOwner && activeTicket.status === 'frarda-bekliyor') && <button type="button" disabled={supportSending} onClick={() => void performTeamAction(activeTicket.id, 'claim')}>Talebi üzerine al</button>}
                        {activeTicket.status === 'acik' && <button type="button" disabled={supportSending} onClick={() => void performTeamAction(activeTicket.id, 'lock')}>Müşteriye kilitle</button>}
                        {activeTicket.status === 'kilitli' && <button type="button" disabled={supportSending} onClick={() => void performTeamAction(activeTicket.id, 'unlock')}>Talebi yeniden aç</button>}
                        {activeTicket.status !== 'frarda-bekliyor' && <button type="button" disabled={supportSending} onClick={() => void performTeamAction(activeTicket.id, 'escalate')}>FrArda’ya ilet</button>}
                        <button type="button" className="close-ticket-action" disabled={supportSending} onClick={() => void performTeamAction(activeTicket.id, 'close')}>Talebi sonlandır</button>
                      </div>}
                      <div className="message-list">{activeTicket.messages?.length ? activeTicket.messages.map((message) => { const isAi = message.authorId === 'frarda-ai'; const isMine = message.authorId === user.id; return <article className={`message ${isMine ? 'mine' : ''} ${isAi ? 'assistant' : ''}`} key={message.id}><span className={`message-avatar ${isAi ? 'message-avatar-ai' : ''}`}>{isAi ? <Star size={16} fill="currentColor" strokeWidth={1.5} /> : isMine ? <UserAvatar user={user} /> : 'FR'}</span><div><div className="message-meta"><b>{isMine ? user.name : isAi ? 'FrFamily Shop' : message.authorName || 'FrFamily Shop'}</b><small>{dateText(message.createdAt)}</small></div><p>{message.body}</p></div></article>; }) : <div className="message-empty"><MessageCircle size={24} /><p>Talebin alındı. Yapay zekâ yanıtı ve destek ekibinin mesajları burada görünecek.</p></div>}</div>
                      {supportInboxMode === 'my' && activeTicket.status === 'bekliyor' && <div className="support-escalate-prompt"><span>Yapay zekâ sorunu çözmedi mi?</span><button type="button" disabled={supportSending} onClick={() => void escalateSupportTicket(activeTicket.id)}>Destek ekibine aktar <ArrowRight size={14} /></button></div>}
                      {canReplyToActiveTicket
                        ? <form className="message-compose" onSubmit={(event) => { event.preventDefault(); void sendSupportMessage(activeTicket.id); }}><input data-testid="support-message" value={supportMessage} onChange={(event) => setSupportMessage(event.target.value)} placeholder={supportInboxMode === 'team' ? 'Müşteriye yanıt yaz...' : 'Mesajını yaz...'} /><button data-testid="send-support-message" aria-label="Mesajı gönder" type="submit" disabled={!supportMessage.trim() || supportSending}><ArrowRight size={18} /></button></form>
                        : <div className="closed-note">{activeTicket.status === 'kapali' ? 'Bu destek talebi sonlandırıldı.' : activeTicket.status === 'frarda-bekliyor' ? 'Talep FrArda’nın incelemesinde; bu aşamada yeni mesaj gönderemezsin.' : 'Talep destek ekibinde veya kilitli; yeni mesaj gönderemezsin.'}</div>}
                    </> : <div className="message-empty"><MessageCircle size={24} /><p>{supportInboxMode === 'team' ? 'Ekip kuyruğundan bir talep seç.' : 'Bir destek talebi seç veya yeni talep oluştur.'}</p></div>}
                </div>
              </div>}
      </section>}

      <section className="closing-banner"><div className="closing-logo"><BrandMark imageUrl={serverIconUrl} /></div><div><p className="eyebrow">FrFamily Shop</p><h2>FR Family dünyası burada başlar.</h2><p>Rollerini seç, coinlerini değerlendir ve FR Family dünyasında kendine ait bir iz bırak.</p></div><div className="closing-stamp"><UsersRound size={17} /><span>FR FAMILY<br />COMMUNITY</span></div></section>
      <footer className="footer">
        <span><LockKeyhole size={13} /> Güvenli sipariş</span>
        <nav className="footer-legal" aria-label="Yasal bilgiler">
          <button type="button" onClick={() => setLegalOpen('privacy')}>Gizlilik ve KVKK</button>
          <button type="button" onClick={() => setLegalOpen('terms')}>Kullanım koşulları</button>
          <button type="button" onClick={() => setLegalOpen('delivery')}>Sipariş ve teslimat politikası</button>
          <button type="button" onClick={() => setLegalOpen('cookies')}>Discord bağlantısı ve oturum</button>
        </nav>
        <small className="copyright">© 2026 FrFamily Shop. Tüm hakları saklıdır.</small>
      </footer>
    </div>

    {legalOpen && <div className="info-backdrop legal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setLegalOpen(null); }}>
      <section className="info-panel legal-panel" role="dialog" aria-modal="true" aria-labelledby="legal-panel-title">
        <button className="info-close" type="button" aria-label="Pencereyi kapat" onClick={() => setLegalOpen(null)}><X size={18} /></button>
        <p className="eyebrow">FrFamily Shop · BİLGİLENDİRME</p>
        {legalOpen === 'privacy' ? <>
          <h2 id="legal-panel-title">Gizlilik ve KVKK bilgilendirmesi</h2>
          <p className="info-intro">FrFamily Shop, Discord uygulaması içinde çalışan bir mağazadır. Mağaza işlemleri için gerekli Discord hesap ve sunucu bilgileri kullanılır.</p>
          <div className="legal-copy">
            <h3>İşlenebilen bilgiler</h3>
            <p>Discord kullanıcı kimliği, kullanıcı adı, görünen ad, profil görseli ve sunucu üyeliği/yetki bilgileri; mağaza siparişleri, Coin bakiyesi ve işlem geçmişi; destek talepleri, destek mesajları ve talep durumları işlenebilir.</p>
            <h3>İşleme amaçları</h3>
            <p>Discord hesabını doğrulamak, mağaza ve sunucu yetkilerini kontrol etmek, siparişleri yürütmek, Coin hareketlerini kaydetmek, destek taleplerini yanıtlamak, kötüye kullanımı önlemek ve hizmet güvenliğini sağlamak.</p>
            <h3>Yapay zekâ destek hizmeti</h3>
            <p>Destek talebine otomatik yanıt üretmek için ilgili destek konusu, konuşmanın son mesajları ve yalnızca talep sahibine ait sınırlı sipariş bilgileri Groq AI hizmetine gönderilebilir. Destek konuşmasına parola, ödeme kartı bilgisi veya başka bir kişinin özel bilgisini yazma.</p>
            <h3>Hizmet sağlayıcılar ve aktarım</h3>
            <p>Discord, hesap doğrulama ve sunucu bilgileri için; Groq, otomatik destek yanıtı için; mağazanın barındırma altyapısı ise uygulamanın çalışması ve verilerin saklanması için kullanılabilir. Bu hizmet sağlayıcıların kendi gizlilik koşulları da geçerlidir.</p>
            <h3>Saklama ve başvuru</h3>
            <p>Veriler hizmetin yürütülmesi, güvenlik ve olası uyuşmazlıkların takibi için gerekli olduğu süre boyunca tutulabilir. Kesin saklama ve silme süreleri, veri sorumlusu tarafından belirlenip bu metne eklenmelidir. Bilgilerine erişme, düzeltme veya silme talebini Destek Merkezi üzerinden iletebilirsin; yasal saklama yükümlülükleri bulunan kayıtlar hemen silinemeyebilir.</p>
            <h3>Veri talepleri</h3><p>Hesabınla ilişkilendirilen mağaza kayıtları hakkında erişim, düzeltme veya silme talebini Destek Merkezi üzerinden iletebilirsin. Talebin, ilgili kayıtlar ve hizmetin güvenli çalışma gereklilikleri dikkate alınarak değerlendirilir.</p>
            <p className="legal-note">Bu ekran, uygulamanın teknik veri kullanımını açıklar; tek başına hukuki danışmanlık veya KVKK uyumluluk garantisi değildir.</p>
          </div>
        </> : legalOpen === 'terms' ? <>
          <h2 id="legal-panel-title">Kullanım koşulları</h2>
          <p className="info-intro">FrFamily Shop'u kullanarak aşağıdaki temel kurallara uymayı kabul etmiş olursun.</p>
          <div className="legal-copy">
            <h3>Hesap ve güvenlik</h3><p>Mağaza işlemleri Discord hesabınla ilişkilendirilir. Hesabının güvenliğinden ve hesabın üzerinden yapılan işlemlerden sen sorumlusun. Giriş bilgilerini veya oturum bağlantılarını kimseyle paylaşma.</p>
            <h3>Sipariş ve teslimat</h3><p>Coin karşılığında alınan rol ve dijital ödül siparişleri mağaza kayıtları ve sunucu kuralları doğrultusunda işlenir. Mağaza üzerinden gerçek para ile VIP veya başka bir ürün satışı yapılmaz. Bazı teslimatlar yönetici kontrolüyle manuel yapılabilir. Sipariş durumunu Siparişlerim bölümünden takip et; sorunlarda Destek Merkezi'ni kullan.</p>
            <h3>Coin ve dijital ürünler</h3><p>Coinler ücretsiz olarak oyun/ekonomi komutlarıyla kazanılan, yalnızca FR Family mağazası ve sunucusu içinde kullanılabilen sanal puanlardır. Coinlerin gerçek para veya nakit karşılığı yoktur; satılamaz, nakde çevrilemez ve platform dışına aktarılamaz. Hatalı işlem, kötüye kullanım veya güvenlik şüphesinde işlem incelemeye alınabilir.</p>
            <h3>Kötüye kullanım</h3><p>Hizmeti yanıltma, yetkisiz erişim, açıkları kötüye kullanma veya diğer kullanıcıların verilerine erişmeye çalışma amacıyla kullanamazsın. Sunucu ve Discord kuralları ayrıca geçerlidir.</p>
            <h3>Değişiklikler ve destek</h3><p>Ürünler, fiyatlar, kampanyalar ve hizmet özellikleri yönetim tarafından güncellenebilir. Bu koşullarla ilgili sorularını Destek Merkezi üzerinden iletebilirsin.</p>
            <p className="legal-note">Bu koşullar genel bir kullanım taslağıdır. Mağazanın gerçek satış/teslimat ve iade kurallarıyla uyumlu hâle getirilmeden hukuki sözleşme olarak değerlendirilmemelidir.</p>
          </div>
        </> : legalOpen === 'delivery' ? <>
          <h2 id="legal-panel-title">Sipariş ve teslimat politikası</h2>
          <p className="info-intro">FrFamily Shop üzerinden verilen dijital ürün ve rol siparişlerinin işleyişi.</p>
          <div className="legal-copy">
            <h3>Siparişin işleme alınması</h3>
            <p>Bu mağazada gerçek para ile ödeme alınmaz. Siparişler yalnızca ücretsiz kazanılan Coin bakiyesi kullanılarak oluşturulur; Coin bakiyesi ve ürün bilgisi sunucu tarafından kontrol edilir. Başarılı sipariş Siparişlerim bölümünde görüntülenir.</p>
            <h3>Teslimat süresi</h3>
            <p>Teslimat süresi ürün türüne ve gerekli yönetici kontrollerine göre değişebilir. Mağaza tarafından ayrıca belirtilmedikçe kesin bir saat veya gün garantisi verilmez. Manuel teslimat gerektiren ürünlerde işlem yönetici tarafından tamamlanır.</p>
            <h3>Teslimat durumunu takip etme</h3>
            <p>Siparişinin güncel durumunu Siparişlerim bölümünden takip et. Durum uzun süre değişmezse sipariş numaranla Destek Merkezi üzerinden talep oluştur.</p>
            <h3>İptal, hata ve eksik teslimat</h3>
            <p>Yanlış ürün, eksik teslimat veya teknik hata fark edersen yeni bir sipariş vermeden önce Destek Merkezi'ne başvur. Coin iadesi veya düzeltme, sipariş kayıtları incelendikten sonra yönetim tarafından uygulanır; otomatik iade yalnızca sistemin ilgili sipariş için bunu doğruladığı durumlarda gerçekleşir.</p>
            <p className="legal-note">Bu politika, mağazanın mevcut işleyişine göre genel bilgilendirmedir. Ürün sayfasında belirtilen özel teslimat koşulları varsa ilgili ürün açıklaması esas alınır.</p>
          </div>
        </> : <>
          <h2 id="legal-panel-title">Discord bağlantısı ve oturum</h2>
          <div className="legal-copy">
            <p>FrFamily Shop, web sitesi kullanıcı adı ve şifresiyle giriş yaptırmaz. Discord uygulaması içinde açıldığında Discord Embedded App yetkilendirme ekranı üzerinden hesabını doğrular.</p>
            <p>Uygulama, kimliğini tanımak ve bağlı sunucu bağlamını kontrol etmek için Discord tarafından sunulan sınırlı izinleri ister. Bu sürümde kullanılan izin kapsamları kimlik, sunucu listesi ve uygulama komutlarıyla ilgilidir.</p>
            <p>Discord uygulama ayarlarından FrFamily Shop erişimini kaldırırsan, mağazayı yeniden açtığında gerekli Discord yetkilerini tekrar vermen istenebilir. Bu, mağazanın yeniden hesabını doğrulaması için gereklidir.</p>
            <p>Mağaza, uygulama oturumunu ve bazı arayüz tercihlerini cihazındaki oturum/yerel depolama alanında tutabilir. Bu nedenle bu ekranı “çerez politikası” olarak değil, Discord bağlantısı ve oturum bilgilendirmesi olarak adlandırıyoruz.</p>
          </div>
        </>}
        <div className="legal-actions"><button className="button-soft" type="button" onClick={() => setLegalOpen(null)}>Kapat</button><button className="button-primary" type="button" onClick={() => { setLegalOpen(null); chooseView('support'); }}>Veri talebi / Destek Merkezi</button></div>
      </section>
    </div>}

    {infoOpen && activeView === 'shop' && <div className="info-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) dismissInfo(); }}>
      <section className="info-panel" role="dialog" aria-modal="true" aria-labelledby="info-panel-title">
        <button className="info-close" type="button" aria-label="Bilgilendirmeyi kapat" onClick={dismissInfo}><X size={18} /></button>
        <p className="eyebrow">FrFamily Shop · EKONOMİ REHBERİ</p>
        <h2 id="info-panel-title">Coin kazan, toplulukta öne çık.</h2>
        <p className="info-intro">Mağaza ve ekonomi sistemi tüm sunucu üyelerine ücretsiz açıktır. Herkes ekonomi komutlarıyla Coin kazanabilir ve Coinlerini mağazada kullanabilir. VIP rolü veya gerçek para ödemesi gerekmez.</p>
        <div className="info-command-grid">
          <article><strong>Coin kazan · Herkes için açık</strong><code>/günlük</code><code>/çalış</code><code>/kazı</code><small>Bu komutlarla Coin kazanabilirsin.</small></article>
          <article><strong>Bakiyeni yönet</strong><code>/coin</code><code>/ekonomi</code><code>/profil</code><code>/zenginler</code></article>
          <article><strong>Oyunlara katıl</strong><code>/yazı-tura</code><code>/zar</code><code>/slot</code></article>
        </div>
        <button className="info-dismiss" type="button" onClick={dismissInfo}>Anladım</button>
      </section>
    </div>}

    {selected && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
      <section className="product-modal" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
        <button className="modal-close" data-testid="close-product-modal" aria-label="Kapat" onClick={() => setSelected(null)}><X size={19} /></button>
        <ProductArt product={selected} large />
        <span className="product-category">{selected.category}</span><h2 id="product-modal-title">{selected.name}</h2><p className="modal-description">{selected.description} Sipariş oluşturulduğunda coin bakiyen sunucu tarafından doğrulanır ve talebin yönetici onayına iletilir.</p>
        {selected.id === 'special-role' && <label className="special-field"><span>İstediğin özel rolü açıkla</span><textarea data-testid="special-role-description" value={specialDescription} onChange={(event) => setSpecialDescription(event.target.value)} placeholder="Rol adı, renk, yetkiler ve diğer detaylar..." maxLength={2000} /></label>}
        <div className="modal-price">
          <div><small>{selectedDiscountPercent > 0 ? 'İNDİRİMLİ ÜRÜN TUTARI' : 'ÜRÜN TUTARI'}</small>{selectedDiscountPercent > 0 && <s className="modal-original-price">{money(selected.originalPrice ?? selected.price)}</s>}<span className="modal-coin-amount"><CoinToken large /><strong className={selectedDiscountPercent > 0 ? 'sale-price' : ''}>{selected.price.toLocaleString('tr-TR')}</strong><em>COIN</em>{selectedDiscountPercent > 0 && <em className="modal-discount-badge">-%{selectedDiscountPercent}</em>}</span>{selectedDiscountPercent > 0 && <small className="modal-savings">{money(Number(selected.originalPrice) - selected.price)} indirim</small>}</div>
          <div><small>MEVCUT BAKİYE</small><span className="modal-coin-amount"><CoinToken large /><strong>{balance.toLocaleString('tr-TR')}</strong><em>COIN</em></span></div>
        </div>
        {selected.stock != null && <p className={`modal-stock ${selected.stock < 1 ? 'sold-out' : ''}`}>{selected.stock < 1 ? 'Bu ürün stokta kalmadı.' : `${selected.stock} adet stokta`}</p>}
        <button className="button-primary purchase-button" data-testid="purchase-product" disabled={maintenance.active || selected.stock != null && selected.stock < 1 || balance < selected.price || !session} onClick={() => void buy()}>{maintenance.active ? 'Bakım modu aktif' : selected.stock != null && selected.stock < 1 ? 'Stok yok' : !session ? 'Discord bağlantısı bekleniyor' : balance < selected.price ? 'Yetersiz coin' : 'Satın alma talebi oluştur'}<ArrowRight size={17} /></button>
        {!session && <p className="purchase-hint">Satın alma için doğrulanmış Discord oturumu gerekir.</p>}
        <button className="modal-cancel" data-testid="cancel-purchase" onClick={() => { setSelected(null); setSpecialDescription(''); }}>Vazgeç</button>
      </section>
    </div>}
    {giftProduct && <div className="modal-backdrop gift-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !giftSubmitting) setGiftProduct(null); }}>
      <section className="product-modal gift-modal" role="dialog" aria-modal="true" aria-labelledby="gift-modal-title">
        <button className="modal-close" data-testid="close-gift-modal" aria-label="Kapat" disabled={giftSubmitting} onClick={() => setGiftProduct(null)}><X size={19} /></button>
        <div className="gift-modal-heading"><span className="gift-modal-icon"><Gift size={24} /></span><div><span className="eyebrow">FR FAMILY HEDİYE</span><small>Bir arkadaşına sürpriz gönder</small></div></div>
        <div className="gift-product-summary"><ProductArt product={giftProduct} /><div><span className="product-category">{giftProduct.category}</span><h2 id="gift-modal-title">{giftProduct.name}</h2></div></div>
        <div className="gift-price-summary">
          <div><small>ÖDENECEK TUTAR</small>{productDiscountPercent(giftProduct, campaign) > 0 && <s>{money(giftProduct.originalPrice ?? giftProduct.price)}</s>}<strong>{money(giftProduct.price)}</strong></div>
          <div><small>BAKİYEN</small><strong>{money(balance)}</strong></div>
        </div>
        <div className="gift-id-field">
          <label htmlFor="gift-member-search">Hediye alıcısı</label>
          <div className="gift-member-picker">
            <input id="gift-member-search" data-testid="gift-recipient-search" type="search" autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={!giftRecipient && giftMembers.length > 0} value={giftRecipient?.name ?? giftMemberQuery} onChange={(event) => { setGiftRecipient(null); setGiftMemberQuery(event.target.value); }} placeholder="Sunucu üyesi ara..." />
            {!giftRecipient && giftMembersLoading && <small className="gift-member-loading">Üyeler aranıyor…</small>}
            {!giftRecipient && giftMembers.length > 0 && <div className="gift-member-results" role="listbox">{giftMembers.map((member) => <button type="button" role="option" aria-selected="false" key={member.id} onClick={() => { setGiftRecipient(member); setGiftMemberQuery(''); }}><span>{member.name}</span><small>@{member.username}</small></button>)}</div>}
          </div>
          {!giftRecipient && giftMemberQuery.trim().length < 2 && <small className="gift-member-hint">Bir sunucu üyesinin adından en az 2 harf yaz.</small>}
          {!giftRecipient && giftMemberSearchError && <small className="gift-validation">{giftMemberSearchError}</small>}
          {!giftRecipient && !giftMemberSearchError && !giftMembersLoading && giftMemberQuery.trim().length >= 2 && giftMembers.length === 0 && <small className="gift-member-hint">Eşleşen sunucu üyesi bulunamadı.</small>}
        </div>
        {giftRecipient && <div className="gift-recipient-preview"><span><Gift size={15} /></span><div>Hediye alıcısı <b>{giftRecipient.name}</b><small>@{giftRecipient.username}</small></div><BadgeCheck size={16} /><button type="button" aria-label="Alıcıyı değiştir" onClick={() => { setGiftRecipient(null); setGiftMemberQuery(''); }}><X size={14} /></button></div>}
        {giftProduct.id === 'special-role' && <label className="gift-id-field gift-description-field"><span>İstenen özel rolü açıkla</span><textarea data-testid="gift-special-description" value={giftSpecialDescription} onChange={(event) => setGiftSpecialDescription(event.target.value)} placeholder="Rol adı, renk ve diğer detaylar..." maxLength={2000} /></label>}
        <div className="gift-delivery-note"><Clock3 size={15} /><span>Yönetici onayından sonra manuel teslim edilir. En geç 2 iş günü içinde tamamlanır; hafta sonları iş günü sayılmaz. Süre aşılırsa Coin otomatik iade edilir.</span></div>
        {!session && <p className="purchase-hint">Hediye siparişi için Discord hesabını bağla.</p>}
        <button className="button-primary gift-submit-button" data-testid="submit-gift" disabled={!session || giftSubmitting || maintenance.active || !giftRecipient || giftRecipient.id === String(user.id || '') || balance < giftProduct.price || giftProduct.stock != null && giftProduct.stock < 1 || giftProduct.id === 'special-role' && giftSpecialDescription.trim().length < 5} onClick={() => void submitGift()}>{giftSubmitting ? 'İstek iletiliyor…' : maintenance.active ? 'Mağaza bakımda' : balance < giftProduct.price ? 'Yetersiz coin' : 'Hediye isteğini gönder'}<Gift size={17} /></button>
        <button className="modal-cancel" data-testid="cancel-gift" disabled={giftSubmitting} onClick={() => setGiftProduct(null)}>Vazgeç</button>
      </section>
    </div>}
    {maintenance.active && <div className="maintenance-overlay" role="dialog" aria-modal="true"><div className="maintenance-card"><span><LockKeyhole size={25} /></span><p className="eyebrow">FR FAMILY</p><h2>Mağaza bakımda</h2><p>{maintenance.message || 'Mağaza üzerinde kısa bir çalışma yapılıyor. Lütfen daha sonra tekrar deneyin.'}</p><small>Bu sırada sipariş ve ödeme işlemleri kullanılamaz.</small></div></div>}
    {toast && <div className="toast" role="status"><span><Check size={15} /></span>{toast}<button aria-label="Bildirimi kapat" onClick={() => setToast('')}><X size={14} /></button></div>}
  </main>;
}

function EmptyState({ title, description, Icon }: { title: string; description: string; Icon: typeof Package }) {
  return <div className="empty-state"><span><Icon size={22} /></span><h2>{title}</h2><p>{description}</p></div>;
}
function LoadingRows() {
  return <div className="loading-rows" aria-label="Yükleniyor"><span /><span /><span /></div>;
}
