const http = require('http');
const fs = require('fs');
const path = require('path');
const { createSQLite, createPostgres } = require('./checkin-store.js');
const fallback = require('./fallback-store.js');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY_BYTES = 1024 * 32;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const STATS_TIME_ZONE = process.env.STATS_TIME_ZONE || 'Asia/Shanghai';

loadDotEnv(path.join(ROOT, '.env'));
const TEST_STATS = ['staging','test'].includes(process.env.NODE_ENV) || process.env.PSB_STATS_TEST_MODE === '1';
let openStats;
function checkinStore() {
  if (!openStats) {
    openStats = Promise.resolve().then(() => {
      if (process.env.PSB_STATS_DATABASE_URL && !TEST_STATS) return createPostgres(process.env.PSB_STATS_DATABASE_URL);
      if (process.env.RENDER === 'true' && !TEST_STATS) throw new Error('PSB statistics require persistent database.');
      return createSQLite(DATA_DIR);
    }).catch(error => {openStats=undefined;throw error;});
  }
  return openStats;
}

let openFallback;
function fallbackStore(){
  if(!openFallback){
    openFallback=Promise.resolve().then(()=>{
      if(process.env.PSB_STATS_DATABASE_URL)return fallback.createPostgres(process.env.PSB_STATS_DATABASE_URL);
      if(process.env.RENDER==='true')throw new Error('PSB fallback requires persistent database.');
      return fallback.createSQLite(DATA_DIR);
    }).catch(error=>{openFallback=undefined;throw error;});
  }
  return openFallback;
}

const PROGRAMS = {
  MBA: {
    name: '工商管理硕士（MBA）',
    tags: '#MBA #工商管理硕士',
    rankings: [
      '巴黎商学院在2026年QS MBA专业欧洲排名中位列第83。',
      '巴黎商学院在2026年《费加罗报》Best MBA法国排名中位列第10。'
    ]
  },
  DBA: {
    name: '工商管理博士（DBA）',
    tags: '#DBA #工商管理博士 #在职博士'
  },
  EMIF: {
    name: '高级国际金融硕士',
    tags: '#金融硕士 #金融'
  },
  EMAP: {
    name: '应用心理学管理硕士',
    tags: '#心理学硕士 #心理学'
  },
  EMLF: {
    name: '奢侈品与时尚管理硕士',
    tags: '#奢侈品与时尚管理硕士 #时尚管理硕士'
  },
  EMEM: {
    name: '教育管理硕士',
    tags: '#教育管理硕士 #教育管理'
  }
};

const MODES = {
  opening: '开学典礼',
  graduation: '毕业典礼'
};

const DBA_GENERAL_TAGS = '#巴黎商学院 #高顿布克 #高顿布克硕博 #高顿布克';
const GENERAL_TAGS = '#巴黎商学院 #高顿布克 #高顿布克硕博 #高顿布克 #在职研究生 #在职硕士';

const AI_PROMPT_RULES = [
  '标题控制在18-20个字之间。',
  '用在职学员第一人称写一条轻松开心的小红书典礼打卡，直接说今天开学或毕业的心情。语气像分享好消息，不写招生软文、宣传口号、学习心得报告。不要加招生引导。',
  '典礼和喜悦是主角。开学自然带一句对专业的期待，毕业自然带一句学到的东西；可以自然提到一边工作一边读书、工作之余继续学；在职身份不是必写项，不编具体岗位、行业、工作时间或生活经历。专业允许放在正文顺带提，不做课程罗列，不为了凑字扩写案例。',
  '不为了显得真实而编具体场景、道具、私人故事、对话、岗位经历或结果。不要写旧包口袋、试穿白衬衫、买围巾、翻账单等刻意切入。没有相关素材就用日常口语直接表达感受。',
  '变化来自句式、节奏和感受侧重点，不靠杜撰不同人生经历；不用统一的开头、结尾或空泛的成长套话。',
  '标题和正文都禁止用失真感或不敢相信来渲染喜悦，包括“感觉不真实”“像做梦”“不敢相信”“恍惚”“没实感”“不敢相信是真的”“一点真实感都没有”等近义说法。开心就直说，用自然口语，不演惊讶。',
  '标题不写“我在巴黎商学院开学／毕业”“在PSB开学／毕业”等把校名当作典礼地点的句式，不强塞学校全名或专业关键词。优先写一个值得分享的心情或专业相关的期待／收获，校名可在正文自然带到。不要用读某专业啦、某专业开学啦、某专业新生报到、某专业毕业啦这类把专业名当喊话的标题。优先像朋友圈分享一条开学或毕业近况；专业名用正文说清楚即可。',
  '不要提“开学宣言”“不留开学宣言”“毕业宣言”或“不写毕业感言”“这不是学习心得”等元话术，不解释文案该怎么写。直接分享好消息，不用否定开场或假设对话。',
  '根据用户选择的开学典礼或毕业典礼输出对应场景文案。',
  '正文控制在250-300字之间，不含标题与标签。',
  '不得提及身在法国巴黎、去巴黎、塞纳河畔、上海等地点表达，只写参加典礼。',
  '内容保持真实，只使用巴黎商学院给定事实。',
  '默认不写排名，也不留下排名占位符。认证等院校事实不是必写，自然贴合时最多顺带提一项，不堆背书。',
  '必须带通用标签和所选专业对应标签。'
];

const DISBELIEF_COPY = /不真实|真实感|不敢相信|不敢信|难以置信|恍惚|没(?:有|什么|一点)?实感|不(?:太)?有实感|做梦|梦一样|梦一场|梦里|梦幻般|半梦半醒|真的假的|(?:还没|没有|才|刚)反应过来|以为是假的|不敢确定.{0,7}(?:真的|是真的)|怎么(?:可能|就)真的/iu;
const META_COPY = /(?:开学|毕业)(?:宣言|声明|口号)|(?:不|没|无需)(?:打算|想|准备)?(?:写|留|说|发|讲)(?:什么|一篇|一段|一条|一份)?(?:开学|毕业)?(?:感言|宣言|总结|心得)|(?:这|今天)(?:一条|篇|条)?(?:不是|不写成)(?:学习|毕业|开学|心得|成果|招生)/u;
const SCHOOL_AS_PLACE = /在(?:法国)?(?:巴黎商学院(?:PSB)?|PSB(?:巴黎商学院)?)(?:终于|正式|就|已经|顺利|成功|今天|重新|又)*(?:开学|毕业(?:啦|了|咯|呀))/iu;
const PROGRAM_CHANT_TITLE = /(?:读完?|正式读|开始读|今天读)(?:巴黎商学院)?(?:奢侈品(?:与|和)?时尚管理|时尚管理|教育管理|(?:应用)?心理学管理|国际金融|DBA)(?:啦|了|咯|第一天)|(?:奢侈品(?:与|和)?时尚管理|时尚管理|教育管理|(?:应用)?心理学管理|国际金融|DBA)(?:开学啦|毕业啦|读完啦|新生报到)/iu;
function violatesCopyStyle(mainText) {
  const title = mainText.split(/\r?\n/, 1)[0].normalize("NFKC").replace(/[\p{P}\p{Z}\p{S}\p{Cf}\s]/gu, "");
  const compact = mainText.normalize('NFKC').replace(/[\p{P}\p{Z}\p{S}\p{Cf}\s]/gu, '');
  return PROGRAM_CHANT_TITLE.test(title) || DISBELIEF_COPY.test(compact) || META_COPY.test(compact) || SCHOOL_AS_PLACE.test(compact);
}

const PSB_FACTS = [
  '巴黎商学院（Paris School of Business, 简称PSB）是一所国家认可的法国商科管理学院。',
  '巴黎商学院成立于1974年，是法国精英制商学院大学校联盟成员之一。',
  '巴黎商学院同时拥有AACSB、EQUIS、AMBA三大认证。',
  '2026年英国《金融时报》管理学专业全球排名第17。',
  '2025年英国《金融时报》商学院欧洲排名第69。',
  '2026年QS MBA专业欧洲排名第83。',
  '2026年《挑战》（Challenges）Post-Bac五年制商学院法国排名第7。',
  '2026年《费加罗报》管理学专业法国排名第6。',
  '2026年《费加罗报》Best MBA法国排名第10。',
  '2026年《巴黎人学生报》Post-Bac法国排名第5。',
  '2025年《巴黎人学生报》Management International法国排名第10。'
];

const MASTER_RANKING_SENTENCES = [
  '巴黎商学院在2025年英国《金融时报》欧洲商学院排名中位列第69。',
  '巴黎商学院的管理学专业在2026年英国《金融时报》全球排名中位列第17。',
  '巴黎商学院的管理学专业在2026年《费加罗报》法国排名中位列第6。'
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/scan') {
      return handleScan(req, res, url);
    }

    if (req.method === 'GET' && url.pathname === '/api/stats') {
      return handleCopyStats(req, res, url, true);
    }
    if (req.method === 'POST' && url.pathname === '/api/copy-event') {
      return handleCopyEvent(req, res);
    }

    if (req.method === 'GET' && url.pathname === '/api/copy-stats') {
      return handleCopyStats(req, res, url);
    }

    if (req.method === 'GET' && url.pathname === '/api/scan-stats') {
      return handleCopyStats(req, res, url);
    }

    if (req.method === 'GET' && url.pathname === '/api/fallback-status') {
      return handleFallbackStatus(req,res,url);
    }
    if (req.method === 'POST' && url.pathname === '/api/fallback') {
      return handleFallback(req,res);
    }

    if (req.method === 'POST' && url.pathname === '/api/generate') {
      return handleGenerate(req, res);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
    }

    return serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: 'SERVER_ERROR' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`PSB check-in copywriter running on http://${HOST}:${PORT}`);
});

function handleScan(req, res, url) {
  const target = normalizeRedirectPath(url.searchParams.get('to')) || '/';
  res.writeHead(302, {
    Location: target,
    'Cache-Control': 'no-store'
  });
  res.end();
}

async function handleCopyEvent(req, res) {
  const body = await readJsonBody(req).catch(() => null);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const sha = /^[0-9a-f]{64}$/i;
  if (!body || typeof body.browserId !== 'string' || !uuid.test(body.browserId) ||
      typeof body.contentHash !== 'string' || !sha.test(body.contentHash) ||
      typeof body.mode !== 'string' || !Object.hasOwn(MODES, body.mode) ||
      typeof body.program !== 'string' || !Object.hasOwn(PROGRAMS, body.program)) {
    return sendJson(res, 400, { error: 'INVALID_COPY_EVENT' });
  }
  if (TEST_STATS || body.testMode === true) return sendJson(res, 200, {total:0,participants:0,counted:false,testMode:TEST_STATS});
  try {
    const store = await checkinStore();
    const now = new Date();
    const counted = await store.record({browserId:body.browserId.toLowerCase(),contentHash:body.contentHash.toLowerCase(),mode:body.mode,program:body.program,campaign:sanitizeCounterKey(typeof body.campaign==='string'?body.campaign:'default'),dateKey:getDateKey(now),createdAt:now.toISOString()});
    return sendJson(res, 200, { ...await store.totals(), counted, testMode:false });
  } catch {
    return sendJson(res, 503, { error: 'CHECKIN_STATS_UNAVAILABLE' });
  }
}

async function handleCopyStats(req, res, url, summaryOnly=false) {
  res.setHeader('Cache-Control','no-store');
  if (!summaryOnly && !isStatsRequestAuthorized(req, url)) return sendJson(res, 401, { error:'UNAUTHORIZED' });
  try {
    const store = TEST_STATS ? null : await checkinStore();
    const counts = store ? await store.totals() : {total:0,participants:0};
    const result = {...counts,metric:'unique_copies',participantMetric:'unique_browsers_with_copies',testMode:TEST_STATS};
    if (summaryOnly) return sendJson(res,200,result);
    const grouped = store ? await store.breakdown() : {byDate:{},byMode:{},byProgram:{},byCampaign:{}};
    const todayKey=getDateKey();
    return sendJson(res,200,{...result,...grouped,today:grouped.byDate[todayKey]||0,todayKey,timeZone:STATS_TIME_ZONE});
  } catch {
    return sendJson(res,503,{error:'CHECKIN_STATS_UNAVAILABLE'});
  }
}

async function handleFallback(req,res){
  res.setHeader('Cache-Control','no-store');
  const q=await readJsonBody(req).catch(()=>null);
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(!q||typeof q.requestId!=='string'||!uuid.test(q.requestId)||typeof q.mode!=='string'||!Object.hasOwn(MODES,q.mode)||typeof q.program!=='string'||!Object.hasOwn(PROGRAMS,q.program)){
    return sendJson(res,400,{error:'INVALID_FALLBACK_REQUEST'});
  }
  try{
    const event={mode:q.mode,program:q.program,requestId:q.requestId.toLowerCase()};
    const {status,...data}=TEST_STATS?fallback.preview(event):await (await fallbackStore()).allocate(event);
    return sendJson(res,status,data);
  }catch{
    return sendJson(res,503,{error:'FALLBACK_UNAVAILABLE'});
  }
}
async function handleFallbackStatus(req,res,url){
  res.setHeader('Cache-Control','no-store');
  if(!isStatsRequestAuthorized(req,url))return sendJson(res,401,{error:'UNAUTHORIZED'});
  try{
    const remaining=TEST_STATS?fallback.emptyInventory():await (await fallbackStore()).inventory();
    return sendJson(res,200,{remaining,total:Object.values(remaining).reduce((s,n)=>s+n,0),testMode:TEST_STATS});
  }catch{
    return sendJson(res,503,{error:'FALLBACK_UNAVAILABLE'});
  }
}

async function handleGenerate(req, res) {
  if (!process.env.ARK_API_KEY || !process.env.ARK_MODEL) {
    return sendJson(res, 503, {
      error: 'ARK_NOT_CONFIGURED',
      message: 'Please set ARK_API_KEY and ARK_MODEL.'
    });
  }

  const body = await readJsonBody(req);
  const mode = body.mode;
  const program = body.program;

  if (!MODES[mode] || !PROGRAMS[program]) {
    return sendJson(res, 400, { error: 'INVALID_SELECTION' });
  }

  try {
    const content = await callArk(buildPrompt(mode, program));
    const mainText = content.trim().replace(/(?:\n[ \t]*#[^\n]*)+$/, '').trimEnd();
    if (!mainText || violatesCopyStyle(mainText)) {
      return sendJson(res, 502, { error: 'ARK_COPY_REJECTED' });
    }
    const tags = program === 'DBA' ? DBA_GENERAL_TAGS : GENERAL_TAGS;
    const formatted = [mainText, tags, PROGRAMS[program].tags].join('\n');
    return sendJson(res, 200, { content: formatted, source: 'ark' });
  } catch (err) {
    console.error(err);
    return sendJson(res, 502, {
      error: 'ARK_REQUEST_FAILED',
      message: 'Ark API request failed.'
    });
  }
}

function buildPrompt(mode, program) {
  const programInfo = PROGRAMS[program];
  const isDba = program === 'DBA';
  const programInstructions = isDba ? [
    '以在职博士学员第一人称写典礼记录，开头直接分享开学或毕业的心情，不要求先编一个管理问题。',
    'DBA项目学制3年。教学语言为中、英文双语（提供同声传译），授课方式为线上+线下。按场景选用；不推断线下地点、出勤频率、师资或学员经历。',
    '如自然相关，可以顺带提一个研究训练方向，例如文献阅读、研究设计或论文工作坊。不把参考课表说成每个人都亲身经历过的课程或成果。',
    '课程为该届参考安排。不要代写具体职务、研究成果、论文题目、导师原话、活动地点、升职或获奖经历；不要加招生引导。',
    mode === 'opening'
      ? '开学写重新开始学习的开心或对研究训练的期待。'
      : '毕业先庆祝完成学业，再自然提到训练带来的一点认识；不虚构工作事例。'
  ] : [
    program === 'MBA'
      ? '只在自然贴合时提一句工商管理的学习期待或收获。不自行推断MBA学制、授课方式和具体课程。'
      : '项目为线上学习的在职硕士，学制1年。仅在自然贴合时带到，不必每篇都列这些信息。'
  ];
  return [
    `为巴黎商学院PSB${programInfo.name}生成一篇${MODES[mode]}小红书打卡文案。`,
    ...AI_PROMPT_RULES.map((rule) => `- ${rule}`),
    ...programInstructions,
    `通用标签：${isDba ? DBA_GENERAL_TAGS : GENERAL_TAGS}`,
    `专业标签：${programInfo.tags}`,
    '可用事实：',
    ...PSB_FACTS.filter((fact) => !fact.includes('排名')).map((fact) => `- ${fact}`),
    '格式：第一行标题；第二行起正文；最后两行分别放通用标签和专业标签。不要解释，不要 Markdown。'
  ].join('\n');
}

async function callArk(prompt) {
  const baseUrl = (process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, '');
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.ARK_API_KEY}`
      },
      body: JSON.stringify({
        model: process.env.ARK_MODEL,
        messages: [
          {
            role: 'system',
            content: '你只按用户给定规则生成中文小红书文案。'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: 0.85,
        max_tokens: 700,
        thinking: {
          type: 'disabled'
        }
      })
    });
  } finally {
    clearTimeout(timeout);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data.error?.message || data.message || response.statusText;
    throw new Error(`Ark API error: ${detail}`);
  }

  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('Ark API returned empty content.');
  }
  return String(content).trim();
}

function serveStatic(req, res, pathname) {
  const safePath = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
  const target = path.resolve(ROOT, safePath);

  if (!target.startsWith(ROOT) || isHiddenOrIgnored(target)) {
    return sendText(res, 404, 'Not found');
  }

  let filePath = target;
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return sendText(res, 404, 'Not found');
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600'
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}

function isHiddenOrIgnored(filePath) {
  const rel = path.relative(ROOT, filePath);
  const parts = rel.split(path.sep);
  return rel.startsWith('.') || parts.includes('node_modules') || parts.includes('data') || ['server.js','package.json','checkin-store.js','fallback-store.js','fallback-library.json','fallback.test.js','package-lock.json','stats.test.js','patch.py'].includes(rel) || /(?:\.sqlite(?:-(?:wal|shm))?|copy-stats\.json)$/u.test(rel);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
        reject(new Error('Request body too large.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key && process.env[key] == null) process.env[key] = value;
  }
}

function getDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: STATS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function sanitizeCounterKey(value) {
  const normalized = String(value || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return normalized.slice(0, 64) || 'default';
}

function normalizeRedirectPath(value) {
  if (!value) return '/';
  const trimmed = String(value).trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed;
}

function isStatsRequestAuthorized(req, url) {
  const token = process.env.STATS_TOKEN;
  if (!token) return true;

  const queryToken = url.searchParams.get('token');
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return queryToken === token || bearerToken === token;
}
