(function (root) {
  'use strict';
  const DD = root.DeadDrop = root.DeadDrop || {};
  const COLORS = ['red', 'yellow', 'blue', 'black'];
  const COLOR_NAMES = { red: '强攻', yellow: '破防', blue: '架招', black: '暗箱' };
  const DEFINITIONS = [
    { id: 'cleaner', name: '清道夫', side: 'ally', hp: 4, pos: 1, range: [1, 2], names: ['压制射击', '破门撞击', '战术掩护', '烟雾掩体'], effect: 'cover', code: 'F / 01', personality: '保护自己及身后一槽；共享一次反击。' },
    { id: 'bomber', name: '爆破手', side: 'ally', hp: 3, pos: 2, range: [1, 2], names: ['霰弹突袭', '震荡爆破', '紧急规避', '布设诡雷'], effect: 'mine', code: 'F / 02', personality: '破防命中后击退；后排撞墙追加1伤。' },
    { id: 'sniper', name: '狙击手', side: 'ally', hp: 3, pos: 3, range: [2, 3], names: ['精准点杀', '穿甲弹', '隐蔽反击', '窃听终端'], effect: 'wire', code: 'F / 03', personality: '常规射程为敌方2—3号槽，窃听自动揭示。' },
    { id: 'warden', name: '防暴执法官', side: 'enemy', hp: 4, pos: 1, range: [1, 2], names: ['镇压', '重盾猛击', '重盾架招', '防弹帷幕'], effect: 'cover', code: 'O / 01', personality: '偏爱攻击1号位；HP≤2时更偏爱架招。' },
    { id: 'inquisitor', name: '讯问官', side: 'enemy', hp: 3, pos: 2, range: [1, 2, 3], names: [null, '瓦解射线', '心理防线', '信号干扰'], effect: 'jam', code: 'O / 02', personality: '偏爱用黄牌击穿掩体；无掩体目标时偏爱干扰。' },
    { id: 'assassin', name: '幽灵刺客', side: 'enemy', hp: 3, pos: 3, range: [2, 3], names: ['暗影抹杀', '破甲飞刃', null, '绊雷'], effect: 'mine', code: 'O / 03', personality: '偏爱红牌、3号位与最低HP目标。' }
  ];
  const AI = {
    version: '2.0-prototype.2', validated: false, temperature: 1,
    prior: { red: 0.34, yellow: 0.29, blue: 0.25, black: 0.12 },
    tactical: { cover: 1.2, mine: 1.25, jam: 1.1, interrupt: 0.65, destroyCover: 0.6, stripCover: 0.35 },
    estimates: { mineDamage: 1.1, coverAvoid: 0.6, coverAvoidLowHp: 0.9, blueYellowRisk: 0.5 },
    historyLimit: 0.15, coordinationLimit: 0.2,
    explanation: '先验按目标当前可用牌归一化；最近三轮公开出牌修正≤0.15；队友集火修正≤0.2；蓝牌计入反击收益与黄牌破防风险；红牌打掩体计入消耗掩体价值；不估计玩家实际试选与换位。'
  };
  const emptySideStats = () => ({ redUsed: 0, redInterrupt: 0, blueUsed: 0, blueEffective: 0, yellowUsed: 0, yellowBreak: 0, minesSettled: 0, minesEffective: 0, blocked: 0 });
  const clone = value => JSON.parse(JSON.stringify(value));
  const other = side => side === 'ally' ? 'enemy' : 'ally';
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const rate = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '—';
  const attack = color => color === 'red' || color === 'yellow';
  function hashSeed(value) {
    let h = 2166136261;
    for (const ch of String(value)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return h >>> 0 || 1;
  }
  class Game {
    constructor(options) {
      options = options || {};
      this.seed = String(options.seed || Date.now());
      this.randomState = hashSeed(this.seed);
      this.tutorial = !!options.tutorial;
      this.debug = false;
      this.peek = false;
      this.round = 0;
      this.phase = 'setup';
      this.beat = 0;
      this.cleanupStage = 0;
      this.keys = 2;
      this.units = DEFINITIONS.map((d, order) => Object.assign(clone(d), { maxHp: d.hp, order, alive: true, ready: { red: 1, yellow: 1, blue: 1, black: 1 }, interrupted: false, rewarded: false }));
      this.slots = { ally: [null, {}, {}, {}], enemy: [null, {}, {}, {}] };
      this.plans = {};
      this.actions = {};
      this.revealed = {};
      this.logs = [];
      this.records = [];
      this.events = [];
      this.history = [];
      this.jamRounds = [];
      this.result = null;
      this.stats = { redUsed: 0, redInterrupt: 0, blueUsed: 0, blueEffective: 0, yellowUsed: 0, yellowBreak: 0, minesSettled: 0, minesEffective: 0, wires: [], decrypts: 0, changesAfterDecrypt: 0, planningMs: 0, resolutionMs: 0, fastUses: 0, firstKill: null, swapRounds: [], blocked: 0, bySide: { ally: emptySideStats(), enemy: emptySideStats() } };
      this.beginRound();
    }
    get(id) { return this.units.find(u => u.id === id); }
    living(side) { return this.units.filter(u => u.alive && (!side || u.side === side)); }
    at(side, pos) { return this.units.find(u => u.alive && u.side === side && u.pos === pos) || null; }
    slot(side, pos) { return this.slots[side][pos]; }
    record(type, data) { this.records.push({ index: this.records.length, round: this.round, type, data: clone(data || {}) }); }
    log(text, kind, extra) {
      const entry = Object.assign({ round: this.round, beat: this.beat, text, kind: kind || 'info' }, extra || {});
      this.logs.push(entry); this.events.push(entry);
    }
    random(label) {
      let t = this.randomState += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      const value = ((t ^ t >>> 14) >>> 0) / 4294967296;
      this.randomState >>>= 0;
      this.record('random', { label, value, state: this.randomState });
      return value;
    }
    available(unit, color) { return !!unit.names[COLORS.indexOf(color)] && unit.alive && unit.ready[color] <= this.round; }
    protection(unit) { return unit.id === 'cleaner' && unit.pos < 3 ? [unit.pos, unit.pos + 1] : [unit.pos]; }
    actionProtection(action) {
      return this.phase !== 'planning' && this.guardSlots[action.actor] ? this.guardSlots[action.actor].slice() : this.protection(this.get(action.actor));
    }
    targets(unit, color) {
      if (!this.available(unit, color)) return [];
      const enemySide = other(unit.side);
      if (attack(color)) return (this.ranges[unit.id] || unit.range).filter(pos => this.at(enemySide, pos)).map(pos => ({ side: enemySide, pos }));
      if (color === 'blue' || unit.effect === 'jam') return [null];
      let side = unit.effect === 'cover' ? unit.side : enemySide;
      let positions = [1, 2, 3];
      if (unit.id === 'warden') {
        const uncoveredFriends = this.living('enemy').filter(u => !this.slot(side, u.pos).cover);
        const minHp = uncoveredFriends.length ? Math.min(...uncoveredFriends.map(u => u.hp)) : Infinity;
        const picks = uncoveredFriends.filter(u => u.hp === minHp).map(u => u.pos);
        if (!this.slot(side, unit.pos).cover) picks.unshift(unit.pos);
        positions = [...new Set(picks)];
      }
      return positions.filter(pos => !this.slot(side, pos)[unit.effect] && (unit.id !== 'assassin' || this.at(side, pos))).map(pos => ({ side, pos }));
    }
    legalActions(unit) {
      return COLORS.flatMap(color => this.targets(unit, color).map(target => ({ actor: unit.id, color, target })));
    }
    beginRound() {
      if (!['setup', 'between'].includes(this.phase)) throw new Error('当前不能进入新回合');
      this.round++; this.beat = 0; this.cleanupStage = 0; this.events = [];
      this.phase = 'planning'; this.plans = {}; this.actions = {}; this.revealed = {};
      this.swap = null; this.roundDecrypts = []; this.wireRevealedIds = []; this.protections = []; this.guardSlots = {};
      this.units.forEach(u => { u.interrupted = false; });
      this.basePositions = Object.fromEntries(this.living('ally').map(u => [u.id, u.pos]));
      this.ranges = {};
      this.living().forEach(u => { this.ranges[u.id] = u.range.some(pos => this.at(other(u.side), pos)) ? u.range.slice() : [1, 2, 3]; });
      this.candidates = Object.fromEntries(this.living('enemy').map(u => [u.id, this.legalActions(u)]));
      this.aiDecisions = [];
      this.living('enemy').forEach(u => {
        let action;
        if (this.tutorial && this.round === 1) {
          const fixed = { warden: { color: 'red', target: { side: 'ally', pos: 1 } }, inquisitor: { color: 'blue', target: null }, assassin: { color: 'red', target: { side: 'ally', pos: 3 } } };
          action = Object.assign({ actor: u.id }, fixed[u.id]);
          this.aiDecisions.push({ actor: u.id, fixed: true, choice: clone(action), reason: '独立教学固定开局；不计入正式统计。' });
        } else action = this.chooseAI(u);
        this.actions[u.id] = clone(action);
      });
      this.jammed = this.jamRounds.includes(this.round);
      this.pool = { red: 0, yellow: 0, blue: 0, black: 0, unknown: 0 };
      this.rawWarnings = { 1: 0, 2: 0, 3: 0 };
      Object.values(this.actions).forEach(a => { this.pool[a.color]++; if (attack(a.color)) this.rawWarnings[a.target.pos]++; });
      // Step 5: collect wiretap reveals before jam selects a hidden warning slot.
      const wireHits = [];
      [1, 2, 3].forEach(pos => {
        const wire = this.slot('enemy', pos).wire;
        const target = this.at('enemy', pos);
        if (wire && this.round > wire.placed && this.round <= wire.placed + 2 && target) {
          wireHits.push({ pos, wire, target });
          this.wireRevealedIds.push(target.id);
        }
      });
      // Step 6: apply signal jam (only hide a slot whose attackers are not all revealed by wiretap).
      this.hiddenWarning = null;
      if (this.jammed && this.living('enemy').length) {
        const list = Object.values(this.actions);
        const hidden = list[Math.floor(this.random('jam-pool') * list.length)];
        this.pool[hidden.color]--; this.pool.unknown = 1;
        const slots = [1, 2, 3].filter(pos => {
          const attackers = Object.values(this.actions).filter(a => attack(a.color) && a.target.pos === pos);
          return attackers.length > 0 && attackers.some(a => !this.wireRevealedIds.includes(a.actor));
        });
        if (slots.length) this.hiddenWarning = slots[Math.floor(this.random('jam-warning') * slots.length)];
      }
      // Freeze the observable commitment-time constraints before any player movement.
      this.observedWarnings = Object.assign({}, this.rawWarnings);
      if (this.hiddenWarning) this.observedWarnings[this.hiddenWarning] = 0;
      this.log('敌方已封存指令。意图池与槽位预警已更新。');
      if (this.jammed) this.log('信号受扰：一个意图计数未知，可能隐藏一处未全明牌槽位预警。', 'warn');
      wireHits.forEach(({ pos, wire, target }) => {
        const inferred = this.intelligence();
        const info = inferred.units[target.id];
        const novel = !info || info.actions !== 1;
        this.revealed[target.id] = 'wire';
        const row = this.stats.wires.find(w => w.id === wire.id);
        if (row) { row.reveals++; if (novel) row.novel++; }
        this.log('窃听敌' + pos + '：' + target.name + '使用' + this.describe(this.actions[target.id]) + '。', 'intel');
        this.record('wire-reveal', { actor: target.id, novel, wire: wire.id });
      });
      this.record('commit', { actions: this.actions, candidates: this.candidates, ranges: this.ranges, pool: this.pool, observedWarnings: this.observedWarnings, revealed: this.revealed, decisions: this.aiDecisions });
      return this.view();
    }
    priorFor(unit) {
      const result = {}; let sum = 0;
      COLORS.forEach(c => { result[c] = this.available(unit, c) ? AI.prior[c] : 0; sum += result[c]; });
      COLORS.forEach(c => { result[c] = sum ? result[c] / sum : 0; });
      const recent = this.history.slice(-3).map(h => h[unit.id]).filter(Boolean);
      if (recent.length) {
        COLORS.forEach(c => { if (result[c]) result[c] += Math.min(AI.historyLimit, recent.filter(a => a.color === c).length / recent.length * AI.historyLimit); });
        sum = Object.values(result).reduce((a, b) => a + b, 0);
        COLORS.forEach(c => { result[c] /= sum; });
      }
      return result;
    }
    scoreAI(unit, action) {
      const target = action.target && this.at(action.target.side, action.target.pos);
      const reasons = [];
      let damage = 0, kill = 0, avoid = 0, tactical = 0, personality = 0, risk = 0, coordination = 0;
      if (attack(action.color) && target) {
        const p = this.priorFor(target);
        let blue = p.blue;
        const cleaner = this.get('cleaner');
        if (target.id !== 'cleaner' && cleaner.alive && this.available(cleaner, 'blue') && this.protection(cleaner).includes(target.pos)) blue = 1 - (1 - blue) * (1 - this.priorFor(cleaner).blue);
        const covered = !!this.slot(target.side, target.pos).cover;
        if (action.color === 'red') {
          const hit = covered ? 0 : 1 - blue;
          damage = hit * (1 + p.yellow); risk = blue;
          kill = target.hp <= 1 ? hit : target.hp <= 2 ? hit * p.yellow : 0;
          tactical = covered ? (1 - blue) * AI.tactical.stripCover : hit * p.yellow * AI.tactical.interrupt;
          if (covered && (1 - blue) > 0.05) reasons.push('消耗掩体价值 +' + tactical.toFixed(2));
        } else {
          damage = 1 + blue;
          kill = target.hp <= 1 ? 1 : target.hp <= 2 ? blue : 0;
          tactical = covered ? AI.tactical.destroyCover : 0;
        }
        if (unit.id === 'warden' && target.pos === 1) { personality++; reasons.push('偏爱1号位 +1'); }
        if (unit.id === 'inquisitor' && covered) { personality += 2; reasons.push('黄牌攻击掩体 +2'); }
        if (unit.id === 'assassin') {
          if (target.pos === 3) { personality++; reasons.push('偏爱3号位 +1'); }
          if (target.hp === Math.min(...this.living('ally').map(u => u.hp))) { personality++; reasons.push('最低HP目标 +1'); }
          if (action.color === 'red') { personality += 0.8; reasons.push('偏爱红牌 +0.8'); }
        }
        if (Object.values(this.actions).some(a => attack(a.color) && same(a.target, action.target))) { coordination = AI.coordinationLimit; reasons.push('有限集火估计 +0.2'); }
      } else if (action.color === 'blue') {
        const threats = this.living('ally').filter(u => this.ranges[u.id].includes(unit.pos));
        let noRedProb = 1, yellowRisk = 0, counterKill = 0;
        threats.forEach(u => {
          const denom = Math.max(1, this.living('enemy').filter(e => this.ranges[u.id].includes(e.pos)).length);
          const pr = this.priorFor(u);
          const pRedHit = pr.red / denom;
          const pYellowHit = pr.yellow / denom;
          avoid += pRedHit;
          noRedProb *= (1 - pRedHit);
          yellowRisk += pYellowHit;
          if (u.hp <= 1) counterKill = 1 - (1 - counterKill) * (1 - pRedHit);
        });
        damage = 1 - noRedProb;
        kill = counterKill;
        risk = yellowRisk * AI.estimates.blueYellowRisk;
        if (damage > 0.05) reasons.push('挡红与反击期望 +' + (2 * damage + 1.5 * avoid).toFixed(2));
        if (yellowRisk > 0.05) reasons.push('防黄牌破防风险 -' + (2 * risk).toFixed(2));
        if (unit.id === 'warden' && unit.hp <= 2) { personality += 2; reasons.push('低血量架招 +2'); }
      } else if (unit.effect === 'cover') {
        tactical = AI.tactical.cover; avoid = target ? (target.hp <= 2 ? AI.estimates.coverAvoidLowHp : AI.estimates.coverAvoid) : 0;
        reasons.push('掩体战术值 1.2');
      } else if (unit.effect === 'mine') {
        tactical = AI.tactical.mine; damage = target && !this.slot(target.side, target.pos).cover ? AI.estimates.mineDamage : 0;
        reasons.push('雷伤期望基于占位先验，非未来换位事实');
      } else if (unit.effect === 'jam') {
        tactical = AI.tactical.jam;
        const hasCover = this.targets(unit, 'yellow').some(t => this.slot(t.side, t.pos).cover);
        if (!hasCover) { personality++; reasons.push('无合法掩体黄牌目标，干扰 +1'); }
      }
      const score = 2 * damage + 3 * kill + 1.5 * avoid + tactical + personality - 2 * risk + coordination;
      return { action: clone(action), score, terms: { damage, kill, avoid, tactical, personality, risk, coordination }, reasons };
    }
    distribution(rows) {
      const max = Math.max(...rows.map(r => r.score));
      const weights = rows.map(r => Math.exp((r.score - max) / AI.temperature));
      const sum = weights.reduce((a, b) => a + b, 0);
      return rows.map((r, i) => Object.assign({}, r, { probability: weights[i] / sum }));
    }
    sample(rows, label) {
      const roll = this.random(label); let total = 0;
      for (const row of rows) { total += row.probability; if (roll < total) return row; }
      return rows[rows.length - 1];
    }
    chooseAI(unit) {
      const scored = this.candidates[unit.id].map(a => this.scoreAI(unit, a));
      if (!scored.length) throw new Error(unit.name + '没有合法行动：规则状态异常');
      const cards = this.distribution(COLORS.filter(c => scored.some(r => r.action.color === c)).map(color => ({ color, score: Math.max(...scored.filter(r => r.action.color === color).map(r => r.score)) })));
      const card = this.sample(cards, unit.id + '-card');
      const targets = this.distribution(scored.filter(r => r.action.color === card.color));
      const choice = this.sample(targets, unit.id + '-target');
      this.aiDecisions.push({ actor: unit.id, cards, targets, allScores: scored, choice: clone(choice.action), reason: choice.reasons.join('；') || '公开可用牌先验与基础收益评分' });
      return choice.action;
    }
    describe(a) {
      if (!a) return '待命';
      const u = this.get(a.actor);
      const name = u.names[COLORS.indexOf(a.color)];
      if (a.color === 'blue') return name + ' → ' + (u.side === 'ally' ? '己' : '敌') + this.actionProtection(a).join('/');
      if (a.color === 'black' && u.effect === 'jam') return name + ' → 下回合';
      return name + ' → ' + (a.target.side === 'ally' ? '己' : '敌') + a.target.pos;
    }
    setPlan(id, color, target) {
      if (this.phase !== 'planning') return { ok: false, reason: '结算已锁定' };
      const unit = this.get(id);
      if (!unit || unit.side !== 'ally' || !unit.alive) return { ok: false, reason: '请选择存活友军' };
      const action = { actor: id, color, target: target || null };
      if (!this.legalActions(unit).some(a => same(a, action))) return { ok: false, reason: '指令冷却中或目标不合法' };
      this.plans[id] = action;
      this.record('plan', action);
      return { ok: true };
    }
    swapUnits(a, b) {
      if (this.phase !== 'planning') return { ok: false, reason: '结算已锁定' };
      const ua = this.get(a), ub = this.get(b);
      if (!ua || !ub || ua === ub || !ua.alive || !ub.alive || ua.side !== 'ally' || ub.side !== 'ally') return { ok: false, reason: '仅可互换两名存活友军' };
      const replaced = !!this.swap;
      Object.keys(this.basePositions).forEach(id => { this.get(id).pos = this.basePositions[id]; });
      [ua.pos, ub.pos] = [ub.pos, ua.pos];
      this.swap = [a, b];
      this.record('swap', { a, b });
      return { ok: true, replaced };
    }
    undoSwap() {
      if (this.phase !== 'planning') return false;
      Object.keys(this.basePositions).forEach(id => { this.get(id).pos = this.basePositions[id]; });
      this.swap = null; this.record('undo-swap'); return true;
    }
    decrypt(id) {
      if (this.phase !== 'planning' || this.keys < 1 || this.revealed[id] || !this.actions[id]) return { ok: false, reason: '无可用密钥或该敌人已经明牌' };
      this.keys--; this.revealed[id] = 'key'; this.stats.decrypts++;
      this.roundDecrypts.push({ id, plans: clone(this.plans), swap: this.swap ? this.swap.slice() : null });
      this.record('decrypt', { id });
      this.log('密钥破译：' + this.get(id).name + ' · ' + this.describe(this.actions[id]) + '。', 'intel');
      return { ok: true };
    }
    canSubmit() {
      const missing = this.living('ally').filter(u => !this.plans[u.id] || !this.legalActions(u).some(a => same(a, this.plans[u.id]))).map(u => u.name);
      return { ok: this.phase === 'planning' && missing.length === 0, missing };
    }
    submit() {
      if (!this.canSubmit().ok) return false;
      this.phase = 'resolving'; this.beat = 0; this.cleanupStage = 0;
      const finalSwap = this.swap ? this.swap.slice() : null;
      this.roundDecrypts.forEach(ctx => {
        const hadPriorPlan = Object.keys(ctx.plans).length > 0 || !!ctx.swap;
        if (!hadPriorPlan) return;
        const planChanged = Object.keys(ctx.plans).some(uid => !same(ctx.plans[uid], this.plans[uid]));
        // The same exchange may be selected in either click order.
        const swapChanged = !same(ctx.swap && ctx.swap.slice().sort(), finalSwap && finalSwap.slice().sort());
        if (planChanged || swapChanged) this.stats.changesAfterDecrypt++;
      });
      Object.assign(this.actions, clone(this.plans));
      Object.values(this.actions).forEach(a => {
        const actor = this.get(a.actor);
        if (a.color === 'blue') this.guardSlots[a.actor] = this.protection(actor);
        actor.ready[a.color] = this.round + (a.color === 'black' ? 3 : 2);
        if (a.color !== 'black') {
          this.stats[a.color + 'Used']++;
          this.stats.bySide[actor.side][a.color + 'Used']++;
        }
      });
      if (this.swap) this.stats.swapRounds.push({ round: this.round, pair: this.swap.slice(), cleanerPosition: this.get('cleaner').pos });
      this.history.push(clone(this.plans));
      this.record('submit', { actions: this.actions, positions: Object.fromEntries(this.living().map(u => [u.id, u.pos])) });
      this.log('行动盖章。双方指令全部公开，冷却开始计算。', 'stamp');
      for (const side of ['ally', 'enemy']) {
        const orders = this.living(side).map(u => u.name + ' · ' + this.describe(this.actions[u.id]));
        this.log((side === 'ally' ? '灰隼' : '黑曜石') + ' ｜ ' + orders.join('，'), 'orders');
      }
      return true;
    }
    active(color) { return Object.values(this.actions).filter(a => a.color === color && this.get(a.actor).alive); }
    establishProtection() {
      this.protections = this.active('blue').map(a => {
        if (!this.guardSlots[a.actor]) this.guardSlots[a.actor] = this.protection(this.get(a.actor));
        return { actor: a.actor, side: this.get(a.actor).side, positions: this.guardSlots[a.actor].slice(), countered: false };
      });
    }
    protector(side, pos) {
      const matches = this.protections.filter(p => p.side === side && p.positions.includes(pos) && this.get(p.actor).alive);
      return matches.find(p => this.get(p.actor).pos === pos) || matches[0] || null;
    }
    damageBatch(hits) {
      hits.forEach(h => {
        const unit = this.get(h.target);
        unit.hp -= h.amount;
        this.log(h.text + '，' + unit.name + ' −' + h.amount + 'HP。', 'damage', {
          target: unit.id, amount: h.amount, source: h.source, cause: h.cause || 'attack',
          side: unit.side, pos: unit.pos, pierced: !!h.pierced, guard: h.guard || null,
          brokeCover: !!h.brokeCover, interrupts: !!h.yellow
        });
      });
      this.confirmDeaths();
    }
    confirmDeaths() {
      const deaths = this.units.filter(u => u.alive && u.hp <= 0);
      if (!deaths.length) return;
      if (!this.stats.firstKill) this.stats.firstKill = { round: this.round, beat: this.beat, by: [...new Set(deaths.map(u => other(u.side)))] };
      deaths.forEach(u => { u.hp = 0; u.alive = false; this.log(u.name + '阵亡；该槽立即空出，取消后续行动与保护。', 'death', { target: u.id }); });
    }
    beatOne() {
      this.active('black').forEach(a => {
        const u = this.get(a.actor);
        if (u.effect === 'jam') { this.jamRounds.push(this.round + 1); this.log(u.name + '登记信号干扰：仅下一回合生效。', 'deploy'); return; }
        const slot = this.slot(a.target.side, a.target.pos);
        if (slot[u.effect]) { this.log(u.name + '部署落空：槽位已有同类状态。', 'warn'); return; }
        const data = { owner: u.id, placed: this.round };
        if (u.effect === 'mine') data.armed = false;
        if (u.effect === 'wire') {
          data.id = 'wire-' + this.round + '-' + u.id;
          this.stats.wires.push({ id: data.id, round: this.round, slot: a.target.pos, reveals: 0, novel: 0 });
        }
        slot[u.effect] = data;
        this.log(u.name + '部署' + this.describe(a) + (u.effect === 'mine' ? '；强制移入即爆，否则下轮末引爆。' : u.effect === 'wire' ? '；后两轮开局生效。' : '；抵挡一次红牌或雷伤。'), 'deploy');
      });
    }
    beatTwo() {
      this.establishProtection();
      const startHp = Object.fromEntries(this.living().map(u => [u.id, u.hp]));
      const blocked = {}; const pending = []; const interrupts = new Set();
      this.active('red').forEach(a => {
        const source = this.get(a.actor), target = this.at(a.target.side, a.target.pos);
        if (!target) { this.log(source.name + '强攻落空：锁定槽已空。', 'miss', { source: source.id, ...a.target }); return; }
        const guard = this.protector(a.target.side, a.target.pos);
        if (guard) {
          (blocked[guard.actor] = blocked[guard.actor] || []).push(a.actor);
          this.stats.blocked++;
          this.stats.bySide[guard.side].blocked++;
          const hasCover = !!this.slot(a.target.side, a.target.pos).cover;
          this.log(this.get(guard.actor).name + '架招格挡' + source.name + ' → ' + target.name + (hasCover ? '，掩体不消耗。' : '。'), 'block', { target: target.id, source: source.id, guard: guard.actor });
          return;
        }
        const yellow = this.actions[target.id] && this.actions[target.id].color === 'yellow';
        pending.push({ source: source.id, target: target.id, amount: yellow ? 2 : 1, side: a.target.side, pos: a.target.pos, yellow, text: source.name + '强攻' + (yellow ? '克制黄牌' : '命中') });
      });
      const absorbed = new Set();
      ['ally', 'enemy'].forEach(side => [1, 2, 3].forEach(pos => {
        const slot = this.slot(side, pos);
        const hits = pending.filter(h => h.side === side && h.pos === pos).sort((a, b) => b.amount - a.amount || this.get(a.source).order - this.get(b.source).order);
        if (slot.cover && hits.length) {
          absorbed.add(hits[0]); delete slot.cover;
          this.log('掩体抵挡' + this.get(hits[0].source).name + '的' + hits[0].amount + '伤强攻；不触发打断。', 'block', { target: hits[0].target, source: hits[0].source, cover: true });
        }
      }));
      const hits = pending.filter(h => !absorbed.has(h));
      hits.forEach(h => { if (h.yellow) { interrupts.add(h.target); this.stats.redInterrupt++; this.stats.bySide[this.get(h.source).side].redInterrupt++; } });
      Object.keys(blocked).forEach(id => {
        const guard = this.protections.find(p => p.actor === id);
        if (guard.countered) return;
        const targets = blocked[id].slice().sort((a, b) => startHp[a] - startHp[b] || this.get(a).order - this.get(b).order);
        guard.countered = true; this.stats.blueEffective++; this.stats.bySide[guard.side].blueEffective++;
        hits.push({ source: id, target: targets[0], amount: 1, cause: 'counter', text: this.get(id).name + '反击（直接伤害）' });
      });
      interrupts.forEach(id => { this.get(id).interrupted = true; this.log(this.get(id).name + '黄牌被打断，第三拍行动取消。', 'interrupt', { target: id }); });
      this.damageBatch(hits);
    }
    beatThree() {
      const hits = [], pushes = [];
      this.active('yellow').forEach(a => {
        const source = this.get(a.actor);
        if (source.interrupted) return;
        const target = this.at(a.target.side, a.target.pos);
        if (!target) { this.log(source.name + '破防落空：锁定槽已空。', 'miss', { source: source.id, ...a.target }); return; }
        const guard = this.protector(a.target.side, a.target.pos);
        const cover = !!this.slot(a.target.side, a.target.pos).cover;
        if (guard || cover) { this.stats.yellowBreak++; this.stats.bySide[source.side].yellowBreak++; }
        hits.push({ source: source.id, target: target.id, amount: guard ? 2 : 1, pierced: !!(guard || cover),
          guard: guard && guard.actor, brokeCover: cover,
          text: source.name + (guard ? '砸穿架招' : '破防命中') + (cover ? '并摧毁掩体' : '') });
        if (source.id === 'bomber') pushes.push(target.id);
      });
      // All hits above read the same pre-damage occupancy and cover snapshot.
      this.active('yellow').filter(a => !this.get(a.actor).interrupted && this.at(a.target.side, a.target.pos)).forEach(a => { delete this.slot(a.target.side, a.target.pos).cover; });
      this.damageBatch(hits);
      const displacementHits = [];
      pushes.forEach(id => {
        const target = this.get(id);
        if (!target.alive) return;
        if (target.pos === 3) {
          displacementHits.push({ source: 'bomber', target: id, amount: 1, cause: 'wall', text: '震荡爆破撞墙（直接伤害）' });
          return;
        }
        const oldPos = target.pos, destination = oldPos + 1;
        const back = this.at(target.side, destination);
        target.pos = destination; if (back) back.pos = oldPos;
        this.log(target.name + '被击退至敌' + destination + (back ? '，与' + back.name + '互换。' : '空槽。'), 'move', { target: id, from: oldPos, to: destination, other: back && back.id });
        [target, back].filter(Boolean).forEach(u => { this.triggerMine(u.side, u.pos, displacementHits, '强制位移触雷'); });
      });
      this.damageBatch(displacementHits);
    }
    triggerMine(side, pos, hits, reason) {
      const slot = this.slot(side, pos), mine = slot.mine;
      if (!mine) return;
      const ownerSide = this.get(mine.owner).side;
      delete slot.mine; this.stats.minesSettled++; this.stats.bySide[ownerSide].minesSettled++;
      const target = this.at(side, pos);
      if (!target) { this.log((side === 'ally' ? '己' : '敌') + pos + '诡雷引爆空槽，雷已清除。', 'explosion', { side, pos, cause: 'mine', source: mine.owner }); return; }
      if (slot.cover) { delete slot.cover; this.log(target.name + '的掩体抵挡诡雷，掩体与雷同时消失。', 'block', { target: target.id, cause: 'mine', source: mine.owner, side, pos, cover: true }); return; }
      this.stats.minesEffective++; this.stats.bySide[ownerSide].minesEffective++;
      hits.push({ source: mine.owner, target: target.id, amount: 2, cause: 'mine', text: reason });
    }
    beatFour() {
      if (this.cleanupStage === 0) {
        const hits = [];
        ['ally', 'enemy'].forEach(side => [1, 2, 3].forEach(pos => {
          const mine = this.slot(side, pos).mine;
          if (mine && mine.placed < this.round) this.triggerMine(side, pos, hits, '旧雷自动引爆');
        }));
        this.damageBatch(hits);
        ['ally', 'enemy'].forEach(side => [1, 2, 3].forEach(pos => {
          const mine = this.slot(side, pos).mine;
          if (mine && mine.placed === this.round) { mine.armed = true; this.log((side === 'ally' ? '己' : '敌') + pos + '新雷武装完毕，下回合末自动引爆。', 'deploy'); }
        }));
        this.cleanupStage = 1;
      } else if (this.cleanupStage === 1) {
        const unrewarded = this.units.filter(u => !u.alive && !u.rewarded);
        if (unrewarded.length) {
          let reward = 0;
          unrewarded.forEach(u => { u.rewarded = true; if (u.side === 'enemy') reward++; });
          this.keys += reward;
          this.log(reward ? '阵亡档案归档。缴获密钥 +' + reward + '，下回合规划可用。' : '己方阵亡档案归档。', reward ? 'reward' : 'info');
        }
        this.cleanupStage = 2;
      } else {
        ['ally', 'enemy'].forEach(side => [1, 2, 3].forEach(pos => {
          const slot = this.slot(side, pos);
          if (slot.wire && this.round >= slot.wire.placed + 2) { delete slot.wire; this.log('敌' + pos + '窃听窗口结束，终端移除。'); }
        }));
        this.jamRounds = this.jamRounds.filter(r => r > this.round);
        this.protections = [];
        const allies = this.living('ally').length, enemies = this.living('enemy').length;
        if (!allies || !enemies) {
          this.result = !allies && !enemies ? 'draw' : allies ? 'win' : 'loss';
          this.phase = 'finished';
          this.log({ win: '行动成功。黑曜石已全灭。', loss: '行动失败。灰隼已全灭。', draw: '双方全灭。行动判定为平局。' }[this.result], 'result');
        } else { this.phase = 'between'; }
        this.cleanupStage = 3;
      }
    }
    step() {
      if (this.phase !== 'resolving') return null;
      this.events = [];
      if (this.beat < 4) this.beat++;
      // Capture intent at beat start, before simultaneous deaths or displacement.
      const casts = Object.values(this.actions).filter(a => {
        const actor = this.get(a.actor);
        if (!actor.alive) return false;
        if (this.beat === 1) return a.color === 'black';
        if (this.beat === 2) return a.color === 'blue' || a.color === 'red';
        return this.beat === 3 && a.color === 'yellow' && !actor.interrupted;
      }).map(a => {
        const actor = this.get(a.actor);
        const from = { side: actor.side, pos: actor.pos };
        const targets = a.color === 'blue'
          ? this.actionProtection(a).map(pos => ({ side: actor.side, pos }))
          : a.target ? [a.target] : [];
        return { actor: actor.id, color: a.color, from, targets };
      });
      const labels = ['', '第一拍 / 暗箱布置', '第二拍 / 强攻与打断', '第三拍 / 破防与击退', '第四拍 / 旧雷引爆'];
      if (this.beat < 4 || this.cleanupStage === 0) this.log(labels[this.beat], 'beat');
      if (this.beat === 1) this.beatOne();
      else if (this.beat === 2) this.beatTwo();
      else if (this.beat === 3) this.beatThree();
      else this.beatFour();
      this.record('step', { beat: this.beat, cleanupStage: this.cleanupStage, casts, events: this.events });
      if (this.phase === 'between' || this.phase === 'finished') this.record('round-end', { result: this.result, units: this.units, slots: this.slots, keys: this.keys, stats: this.stats });
      return { beat: this.beat, cleanupStage: this.cleanupStage, casts: clone(casts), events: clone(this.events), phase: this.phase };
    }
    warnings() {
      const result = {};
      [1, 2, 3].forEach(pos => {
        const sources = Object.values(this.actions).filter(a => this.get(a.actor).side === 'enemy' && attack(a.color) && a.target.pos === pos);
        const known = sources.filter(a => this.revealed[a.actor] || this.phase !== 'planning').length;
        const fullyRevealed = this.living('enemy').every(u => this.revealed[u.id]) || this.phase !== 'planning';
        const obscured = this.jammed && !this.observedWarnings[pos] && !fullyRevealed;
        result[pos] = { count: fullyRevealed ? sources.length : Math.max(this.observedWarnings[pos], known), known, uncertain: obscured, jamRisk: this.jammed && this.phase === 'planning' && !fullyRevealed };
      });
      return result;
    }
    intelligence() {
      const ids = Object.keys(this.candidates || {});
      const lists = ids.map(id => this.revealed[id] ? [this.actions[id]] : this.candidates[id]);
      const accepted = []; const colorSets = {}; const actionSets = {};
      ids.forEach(id => { colorSets[id] = new Set(); actionSets[id] = new Set(); });
      const walk = (depth, chosen, counts, warnings) => {
        if (depth === ids.length) {
          if (COLORS.some(c => counts[c] < this.pool[c])) return;
          if (!this.pool.unknown && COLORS.some(c => counts[c] !== this.pool[c])) return;
          // Enumerate every possible omitted warning (slots with at least one non-wiretapped attacker).
          if (this.jammed) {
            const attacked = [1, 2, 3].filter(pos => warnings[pos] > 0 && chosen.some(a => attack(a.color) && a.target.pos === pos && !this.wireRevealedIds.includes(a.actor)));
            const masks = attacked.length ? attacked : [0];
            if (!masks.some(mask => [1, 2, 3].every(pos => (pos === mask ? 0 : warnings[pos]) === this.observedWarnings[pos]))) return;
          } else if ([1, 2, 3].some(pos => warnings[pos] !== this.observedWarnings[pos])) return;
          accepted.push(chosen.slice());
          chosen.forEach(a => { colorSets[a.actor].add(a.color); actionSets[a.actor].add(JSON.stringify(a)); });
          return;
        }
        lists[depth].forEach(a => {
          const nc = Object.assign({}, counts); nc[a.color]++;
          if (nc[a.color] > this.pool[a.color] + this.pool.unknown) return;
          const nw = Object.assign({}, warnings); if (attack(a.color)) nw[a.target.pos]++;
          walk(depth + 1, chosen.concat(a), nc, nw);
        });
      };
      walk(0, [], { red: 0, yellow: 0, blue: 0, black: 0 }, { 1: 0, 2: 0, 3: 0 });
      return { combinations: accepted.length, units: Object.fromEntries(ids.map(id => [id, { colors: colorSets[id].size, actions: actionSets[id].size }])) };
    }
    setPeek(value) { this.peek = !!value; if (value && this.phase !== 'finished') this.debug = true; this.record('peek', { value: this.peek, debug: this.debug }); }
    addTime(kind, ms) { if (Number.isFinite(ms) && ms > 0) this.stats[kind === 'planning' ? 'planningMs' : 'resolutionMs'] += ms; }
    metrics() {
      const a = this.stats.bySide.ally, e = this.stats.bySide.enemy;
      const totalMs = this.stats.planningMs + this.stats.resolutionMs;
      return {
        '红牌打断率 (己/敌)': rate(a.redInterrupt, a.redUsed) + ' / ' + rate(e.redInterrupt, e.redUsed),
        '蓝牌有效率 (己/敌)': rate(a.blueEffective, a.blueUsed) + ' / ' + rate(e.blueEffective, e.blueUsed),
        '黄牌破防率 (己/敌)': rate(a.yellowBreak, a.yellowUsed) + ' / ' + rate(e.yellowBreak, e.yellowUsed),
        '诡雷有效率 (己/敌)': rate(a.minesEffective, a.minesSettled) + ' / ' + rate(e.minesEffective, e.minesSettled),
        '密钥改策率': rate(this.stats.changesAfterDecrypt, this.stats.decrypts),
        '已格挡攻击 (己/敌)': a.blocked + ' / ' + e.blocked,
        '可见规划用时': (this.stats.planningMs / 1000).toFixed(1) + ' s',
        '结算演出占比': totalMs ? (100 * this.stats.resolutionMs / totalMs).toFixed(1) + '%' : '—'
      };
    }
    exportData() {
      return clone({ schema: 'DeadDropReplay/1', rulesVersion: '2.0', aiParameters: AI, seed: this.seed, tutorial: this.tutorial, debug: this.debug, records: this.records, stats: this.stats, result: this.result, rounds: this.round, remainingHp: { ally: this.living('ally').reduce((s, u) => s + u.hp, 0), enemy: this.living('enemy').reduce((s, u) => s + u.hp, 0) } });
    }
    view() {
      return { round: this.round, phase: this.phase, beat: this.beat, keys: this.keys, units: clone(this.units), slots: clone(this.slots), pool: clone(this.pool), warnings: this.warnings(), plans: clone(this.plans), revealed: clone(this.revealed), enemyActions: Object.fromEntries(Object.entries(this.actions).filter(([id]) => this.get(id).side === 'enemy' && (this.revealed[id] || this.peek || this.phase !== 'planning')).map(([id, a]) => [id, clone(a)])), result: this.result, jammed: this.jammed, swap: this.swap && this.swap.slice(), debug: this.debug, tutorial: this.tutorial };
    }
  }
  function replay(data) {
    if (!data || data.schema !== 'DeadDropReplay/1' || data.rulesVersion !== '2.0' || data.aiParameters.version !== AI.version) throw new Error('复现档案版本不兼容');
    const game = new Game({ seed: data.seed, tutorial: data.tutorial });
    const checks = [];
    data.records.forEach(r => {
      if (r.type === 'commit') {
        if (game.round < r.round) game.beginRound();
        checks.push({ round: r.round, commitMatches: same(game.actions, r.data.actions) });
      } else if (r.type === 'plan') game.setPlan(r.data.actor, r.data.color, r.data.target);
      else if (r.type === 'swap') game.swapUnits(r.data.a, r.data.b);
      else if (r.type === 'undo-swap') game.undoSwap();
      else if (r.type === 'decrypt') game.decrypt(r.data.id);
      else if (r.type === 'peek') game.setPeek(r.data.value);
      else if (r.type === 'submit') game.submit();
      else if (r.type === 'step') game.step();
      else if (r.type === 'round-end') checks.push({ round: r.round, stateMatches: same(game.units, r.data.units) && same(game.slots, r.data.slots) && game.keys === r.data.keys });
    });
    return { game, checks, ok: checks.every(c => c.commitMatches !== false && c.stateMatches !== false) };
  }
  Object.assign(DD, { Game, replay, AI, DEFINITIONS, COLORS, COLOR_NAMES, clone });
})(typeof window === "undefined" ? globalThis : window);

/* DEAD DROP 3.0 · Alpha 0.2
 * 独立的确定性战斗核心。上方 Game 只为尚未迁移的港区页面保留。
 * 状态可用 JSON 保存。只有裁判持有全量状态，界面与策略用 view。
 */
(function (root) {
  'use strict';
  const DD = root.DeadDrop = root.DeadDrop || {};
  const version = '3.0-alpha.2';
  const sides = [0, 1], positions = [1, 2, 3], colors = 'RYBK';
  const copy = value => JSON.parse(JSON.stringify(value));
  function freeze(value) {
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') freeze(child);
    }
    return Object.freeze(value);
  }
  function check(ok, message) {
    if (!ok) throw new Error(message);
  }
  function role(name, side, p, hp, range, cards) {
    return {name, side, p, hp, range, cards, hand: [...colors].filter(c => cards[c])};
  }
  const roles = freeze({
    C: role('清道夫', 0, 1, 5, [1, 2],
      {Y:'破门霰弹', B:'双格架招', K:'部署或修复掩体', U:'工事展开'}),
    B: role('爆破手', 0, 2, 4, [1, 2],
      {R:'压制射击', Y:'爆破霰弹', K:'埋雷', U:'连环雷区'}),
    S: role('狙击手', 0, 3, 4, [2, 3],
      {R:'观测射击', B:'冷静架招', K:'窃听', U:'全域监听'}),
    W: role('防暴执法官', 1, 1, 5, [1, 2],
      {R:'镇压射击', Y:'盾击霰弹', B:'镇压姿态', K:'部署或修复掩体', U:'镇压令'}),
    I: role('讯问官', 1, 2, 4, [1, 2, 3],
      {Y:'拆解霰弹', B:'审讯架招', K:'信号干扰', U:'信号黑洞'}),
    A: role('幽灵刺客', 1, 3, 4, [2, 3],
      {R:'猎杀射击', Y:'闪身霰弹', K:'埋雷', U:'身份互换'})
  });
  const ids = Object.keys(roles);
  const live = (s, side) => ids.map(id => s.units[id]).filter(u =>
    u.hp > 0 && (side === undefined || u.side === side));
  const at = (s, side, t) => live(s, side).find(u => u.p === t);
  const cell = (s, side, t) => s.slots[side][t];
  const ready = (s, u, c) => u.hp > 0 && u.ready[c] <= s.round;
  const attack = a => a.c === 'R' || a.c === 'Y';

  function create(seed = 0) {
    const units = {};
    for (const id of ids) {
      const {side, p, hp, hand} = roles[id];
      units[id] = {id, side, p, hp, max:hp, ready:Object.fromEntries(hand.map(c => [c, 1])),
        ban:0, observe:0, marked:0, last:'', parried:0};
    }
    // 槽位保留原编号。人物换位只交换 p，存活者查询自动排除阵亡者。
    const slots = sides.map(() => [null, ...positions.map(t => ({
      cover:t === 2 ? {hp:2, max:2, owner:null} : null, mine:null, wire:null
    }))]);
    return {version, seed:String(seed), units, slots, phase:'ready', round:1, beat:0,
      used:[false, false], unlocked:false, firstCounter:false, redLimitRound:0,
      alert:0, read:false, priorSwap:[], jam:null, idle:0, result:null,
      info:null, choice:null, events:[], history:[], stats:{mineComboKills:0}};
  }


  // 规划。射程只在开轮按占位取一次，交换和位移不会重新寻找承诺目标。
  function rangeAtOpen(s, u, c) {
    const alive = live(s, 1 - u.side).map(v => v.p).sort();
    const front = u.id === 'A' && c === 'Y' && u.p === 1;
    const list = alive.filter(t => roles[u.id].range.includes(t) || front);
    return list.length ? list : alive;
  }
  function targets(s, u, c) {
    const {id, side} = u;
    if (c === 'R' || c === 'Y') return s.ranges?.[id]?.[c] || rangeAtOpen(s, u, c);
    if (c === 'U') return id === 'A' ? live(s, 1).filter(v => v !== u).map(v => v.p) : [0];
    if (c === 'B') return [0];
    if (id === 'I') return positions;
    if (id === 'C' || id === 'W') {
      const count = positions.filter(t => cell(s, side, t).cover).length;
      const legal = positions.filter(t => {
        const {cover, mine, wire} = cell(s, side, t);
        return cover ? cover.hp < cover.max : count < 2 && !mine?.known && !wire?.known;
      });
      if (id === 'C') return legal;
      const friends = live(s, side).filter(v => legal.includes(v.p));
      const min = Math.min(...friends.map(v => v.hp));
      return friends.filter(v => v === u || v.hp === min).map(v => v.p);
    }
    return positions.filter(t => {
      const tile = cell(s, 1 - side, t);
      return !tile.cover && !(id === 'S' ? tile.wire : tile.mine) &&
        (id !== 'A' || at(s, 1 - side, t));
    });
  }
  const signature = a => a.id + a.c + a.t;
  const key = p => p.swap.join('') + '/' + p.orders.map(signature).join('.');
  const same = (a, b) => a.id === b.id && a.c === b.c && a.t === b.t;
  const has = (p, id) => p.orders.some(a => a.id === id && a.c === 'U');
  function exchange(s, a, b) {
    const u = s.units[a], v = s.units[b];
    [u.p, v.p] = [v.p, u.p];
  }
  function plans(s, side = 0) {
    return enumeratePlans(s, side, null);
  }
  function enumeratePlans(s, side, gate) {
    check(sides.includes(side), '未知阵营');
    const team = live(s, side);
    if (!team.length || s.result) return [];
    // 冻结策略按对手角色表枚举红黄目标。换位后若按槽号重排，同分抽签会漂移。
    const targetOrder = gate?.automatic ? live(s, 0).map(u => u.p) : null;
    const swaps = [[]], all = [], specials = [null];
    if (!side) for (const a of team) for (const b of team) {
      if (a.id < b.id && Math.max(a.ban, b.ban) < s.round) swaps.push([a.id, b.id]);
    }
    if (available(s, side)) {
      for (const u of team) {
        if (u.id === 'W' && !gate && !edict(s).eligible) continue;
        if (targets(s, u, 'U').length) specials.push(u.id);
      }
    }
    for (const ult of specials) {
      // 先固定自愿选择的黑额度，求不换位上限。禁蓝只会删解，不会创造新解。
      const quota = {R:!side && s.redLimitRound === s.round ? 1 : 2, Y:1, B:1, K:ult ? 0 : 1, U:1, '-':3};
      const lists = team.map(u => {
        const list = [], id = u.id;
        for (const c of id === ult ? ['U'] : roles[id].hand) {
          if (c !== 'U' && !ready(s, u, c)) continue;
          const legal = targets(s, u, c);
          const ordered = targetOrder && (c === 'R' || c === 'Y')
            ? targetOrder.filter(t => legal.includes(t)) : legal;
          for (const t of ordered) list.push({id, c, t});
        }
        if (id !== ult) list.push({id, c:'-', t:0});
        return list;
      });
      let best = -1, optimal = [];
      const stack = [];
      function fill(i, n) {
        if (n + team.length - i < best) return;
        if (i === team.length) {
          if (n > best) { best = n; optimal = []; }
          optimal.push(stack.slice());
          return;
        }
        for (const a of lists[i]) if (quota[a.c]) {
          quota[a.c]--;
          stack.push(a);
          fill(i + 1, n + Number(a.c !== '-'));
          stack.pop();
          quota[a.c]++;
        }
      }
      fill(0, 0);
      if (gate && ult === 'W') {
        gate.considered = optimal.length;
        if (!gate.eligible) {
          gate.filtered = optimal.length;
          continue;
        }
      }
      for (const swap of swaps) for (const orders of optimal) {
        if (!orders.some(a => a.c === 'B' && swap.includes(a.id))) {
          all.push({swap:swap.slice(), orders:orders.map(a => ({...a}))});
        }
      }
    }
    return all;
  }
  // 只返回合法整队解的投影。改选先释放本人的旧牌。交换试算不改写输入或战场。
  function preview(s, draft = {}, change = null) {
    check(s.phase === 'ready' || s.phase === 'plan', '只能在规划时试选');
    const swap = (draft.swap || []).slice().sort();
    const orders = (draft.orders || []).filter(a => a.id !== change?.id);
    if (change?.c) orders.push(change);
    check(new Set(orders.map(a => a.id)).size === orders.length, '每人仅一张指令');
    const ult = orders.find(a => a.c === 'U')?.id;
    const base = plans(s).filter(p => p.orders.find(a => a.c === 'U')?.id === ult);
    const pool = base.filter(p => p.swap.length === swap.length && p.swap.every((id, i) => id === swap[i]));
    const fits = (p, a) => p.orders.some(b => same(a, b));
    const valid = pool.filter(p => orders.every(a => fits(p, a)));
    const max = base[0]?.orders.filter(a => a.c !== '-').length ?? null;
    const options = new Map();
    for (const p of valid) for (const a of p.orders) options.set(signature(a), a);
    const conflicts = [];
    if (!valid.length) {
      const compare = pool.length ? pool : base;
      const diff = compare.map(p => pool.length ? orders.filter(a => !fits(p, a)) :
        p.orders.filter(a => swap.includes(a.id) && a.c === 'B'));
      const least = Math.min(...diff.map(row => row.length));
      for (const row of diff) if (row.length === least) for (const a of row) {
        if (!conflicts.some(b => same(a, b))) conflicts.push({...a});
      }
    }
    return {max, possible:!!valid.length, swapLegal:!!pool.length, conflicts,
      options:[...options.values()], plan:valid.length && orders.length === live(s, 0).length ? valid[0] : null};
  }

  // 时钟全部以恢复轮表示。普通成本、实际黄形态与独立延时分开记账。
  function event(s, type, data = {}) {
    s.events.push({round:s.round, beat:s.beat, type, ...data});
  }
  function cost(s, a, form) {
    const u = s.units[a.id];
    if (!roles[a.id].hand.includes(a.c)) return;
    const close = a.c === 'Y' && (form === undefined ? u.p + a.t === 2 : form === 1);
    const until = s.round + (a.c === 'K' || close ? 3 : 2);
    u.ready[a.c] = until;
    event(s, form === undefined ? 'cost' : 'yellowCost', {id:a.id, c:a.c, until});
  }
  function delayClocks(s) {
    for (const {id, c, source} of s.delays) {
      const u = s.units[id];
      if (!u.hp) continue;
      u.ready[c] = Math.max(s.round + 1, u.ready[c]) + 1;
      event(s, 'delay', {id, c, source, until:u.ready[c]});
    }
    s.delays = [];
  }
  function rewardGroup(s, r) {
    if (r.team) return live(s, 0);
    return s.units[r.id].hp ? [s.units[r.id]] : [];
  }
  function refresh(s, reward, c) {
    const changed = [];
    for (const u of rewardGroup(s, reward)) if (u.ready[c] > s.round + 1) {
      u.ready[c] = s.round + 1;
      changed.push(u.id);
    }
    event(s, 'refresh', {...reward, c, changed});
  }
  function settle(s) {
    s.choice = null;
    while (s.rewards.length) {
      const r = s.rewards[0], group = rewardGroup(s, r);
      const list = [...colors].filter(c => (r.team || c !== 'B') &&
        group.some(v => v.ready[c] > s.round + 1));
      if (list.length > 1 && !s.units[r.id].side) {
        s.phase = 'refresh';
        s.choice = list;
        return;
      }
      s.rewards.shift();
      // RYBK 顺序给出执法官红黄黑、讯问官黄黑的个人优先级。
      if (list.length) refresh(s, r, list[0]);
      else event(s, 'refreshVoid', {...r});
    }
    for (const id of s.usedThis) {
      const u = s.units[id];
      if (!u.hp) continue;
      for (const c of roles[id].hand) if (u.ready[c] > s.round + 1) {
        event(s, 'weakness', {id, c, until:++u.ready[c]});
      }
    }
    closeRound(s);
    s.phase = 'ready';
    s.round++;
    s.ranges = null;
  }
  function chooseRefresh(s, c) {
    check(s.phase === 'refresh' && s.choice.includes(c), '无效刷新选择');
    s.inputs.push(c);
    refresh(s, s.rewards.shift(), c);
    settle(s);
  }


  // 情报只发布归并后的记录。问号保留牌背，badge 是授权显示的颜色。
  const visibleColor = a => a.c === 'U' ? 'K' : a.c;
  function intel(s, full = false) {
    if (!full && has(s.foe, 'I')) return {blind:true, frames:null, cards:[]};
    const frames = [0, 0, 0, 0], cards = [], inquisitor = s.units.I;
    for (const a of s.foe.orders) {
      const u = s.units[a.id], p = u.p;
      if (attack(a)) frames[a.t]++;
      if (full) { cards.push({...a, p}); continue; }
      if (a.c === '-') { cards.push({id:a.id, p, c:'-'}); continue; }
      let rank = p;
      if (inquisitor.hp && Math.abs(inquisitor.p - p) === 1) rank++;
      if (a.id === 'A' || (s.read && p === 2)) rank = 3;
      const w = cell(s, 1, p).wire;
      const tapped = w && s.round > w.round && s.round <= w.round + 2;
      const color = visibleColor(a);
      if (tapped || u.observe === s.round) {
        const card = {id:u.id, p, c:color, seen:true};
        if (rank >= 3) Object.assign(card, {c:'?', badge:color});
        if (tapped) Object.assign(card, {scanned:true, skill:a.c, t:a.t});
        cards.push(card);
      } else if (rank === 1) cards.push({id:u.id, p, c:color});
      else cards.push({p, c:rank === 2 ? color : '?'});
    }
    if (!full && s.jam?.round === s.round) {
      const hide = cards.filter(a => !a.seen && a.c !== '-' && a.c !== '?')
        .sort((a, b) => Number(!!a.id) - Number(!!b.id) || a.p - b.p)[0];
      if (hide) { delete hide.id; hide.c = '?'; }
    }
    const safe = cards.map(a => a.id ? a : {c:a.c});
    safe.sort((a,b) => ((a.id || '') + a.c).localeCompare((b.id || '') + b.c, 'en'));
    return {blind:false, frames, cards:safe};
  }
  function raise(s, source) {
    s.alert = Math.min(3, s.alert + 1);
    event(s, 'alert', {source, value:s.alert});
  }
  function publish(s) {
    s.info = intel(s);
    for (const a of s.info.cards) if (a.scanned) raise(s, 'wire');
    event(s, 'intel', {info:copy(s.info), read:s.read});
  }
  function escapeSlot(s, swap) {
    const exposed = swap.filter(id => s.foe.orders.some(a => attack(a) && a.t === s.units[id].p));
    return exposed.length === 1 ? s.units[exposed[0]].p : 0;
  }
  function target(s, a) {
    const u = s.units[a.id], victim = at(s, 1 - u.side, a.t);
    if (!victim || (!u.side && a.t === s.immune)) {
      event(s, 'miss', {id:a.id, t:a.t});
      return null;
    }
    if (u.side && s.escape === a.t) {
      s.escape = 0;
      raise(s, 'escape');
    }
    return victim;
  }
  const identified = (s, id) => s.info.cards.some(a => a.id === id && a.t !== undefined);
  const concealed = a => a.c === 'K' && (a.id === 'A' || a.id === 'I');
  function publicOrder(s, a) {
    return concealed(a) && !identified(s, a.id) ? {id:a.id, c:a.c} : {...a};
  }
  function publicEvent(e) {
    if (e.private) return null;
    if (e.hidden) return {type:e.type, round:e.round, beat:e.beat, id:e.id};
    return e;
  }
  function log(s) {
    return copy(s.events.map(publicEvent).filter(Boolean));
  }
  // 明确列出可见字段。隐藏的布雷和干扰连成功与否也不从战报泄露。
  function view(s, side = 0) {
    check(sides.includes(side), '未知视角');
    const {round, units, slots, read, unlocked, used, alert, redLimitRound, phase,
      idle, beat, result, priorSwap, firstCounter} = s;
    const out = copy({version, round, units, slots, read, unlocked, used, alert, redLimitRound,
      phase, idle, beat, result, priorSwap, firstCounter});
    for (const t of positions) for (const k of ['mine','wire']) {
      const tile = cell(out, side, t);
      if (!tile[k]?.known) tile[k] = null;
      // 对方侦知与否只供裁判使用，部署者不能据此倒推出窃听位置。
      const ownDevice = cell(out, 1 - side, t)[k];
      if (ownDevice) delete ownDevice.known;
    }
    if (side) {
      out.jam = s.jam?.round === round ? {round, t:s.jam.t} : null;
      const previous = s.coordination;
      out.coordination = previous?.round === s.round - 1
        ? {laid:previous.laid, broke2:previous.broke2} : {laid:0, broke2:false};
      // 白名单只放入公开战况和敌方自己的记录，后续界面附加的草稿字段也无法进入策略。
      for (const id of ids) {
        const {side, p, hp, max, ready, ban, marked, last, parried} = out.units[id];
        const clocks = Object.fromEntries(roles[id].hand.map(c => [c, ready[c]]));
        out.units[id] = {id, side, p, hp, max, ready:clocks, ban, marked, last, parried};
      }
      for (const army of sides) for (const t of positions) {
        const {cover, mine, wire} = out.slots[army][t];
        out.slots[army][t] = {cover, mine, wire};
      }
    } else {
      for (const u of Object.values(out.units)) delete u.marked;
      out.info = copy(s.revealed ? s.shown : s.info);
      out.events = log(s);
      out.choice = copy(s.choice);
      if (phase === 'refresh') out.reward = copy(s.rewards[0]);
      if (phase === 'listen') out.draft = copy(s.draft);
      if (s.revealed) out.orders = s.orders.map(a => publicOrder(s, a));
    }
    return out;
  }

  // 开轮到揭牌。给外部调用方一份独立的敌方视图和候选。验证成功才发布整轮。
  function legalPlan(pool, p) {
    check(p && Array.isArray(p.swap) && Array.isArray(p.orders), '缺少整队指令');
    const swap = p.swap.slice().sort();
    const chosen = pool.find(x => x.swap.length === swap.length && x.swap.every((id,i) => id === swap[i]) &&
      x.orders.length === p.orders.length && x.orders.every(a => p.orders.some(b => b && same(a, b))));
    check(chosen, '非法指令、整备、目标或换位');
    return chosen;
  }
  const sealing = new WeakSet();
  function open(s, select) {
    check(!sealing.has(s) && s.phase === 'ready' && !s.result, '本轮已经封存，或尚未处理完选择');
    const next = {...s, beat:0, events:[], read:s.alert >= 3, info:null, choice:null, revealed:false,
      foe:null, draft:null, orders:[], guards:[], immune:0, delays:[], rewards:[], down:[],
      escape:0, moved:[], pushes:[], usedThis:[], removed:[], lost:0, batch:0};
    next.inputs = [];
    next.initial = null;
    next.shown = null;
    next.slots = copy(s.slots);
    expose(next);
    next.ranges = {};
    for (const u of live(next)) {
      next.ranges[u.id] = {R:rangeAtOpen(next, u, 'R'), Y:rangeAtOpen(next, u, 'Y')};
    }
    next.unlocked = unlock(next);
    const visible = view(next, 1);
    next.edict = edict(visible);
    const gate = {...next.edict, automatic:select === undefined, considered:0, filtered:0};
    const pool = enumeratePlans(visible, 1, gate);
    next.decision = null;
    sealing.add(s);
    try {
      if (select === undefined) {
        const picked = enemyDecision(visible, pool, next.seed, gate);
        next.foe = legalPlan(pool, picked.plan);
        next.decision = picked.decision;
      } else {
        const response = typeof select === 'function' ? select(visible, copy(pool)) : select;
        next.foe = legalPlan(pool, response);
      }
    } finally {
      sealing.delete(s);
    }
    next.phase = 'plan';
    publish(next);
    Object.assign(s, next);
    return copy(s.info);
  }
  function finalize(s) {
    const {swap, orders} = s.draft;
    s.choice = null;
    s.phase = 'resolve';
    if (swap.length) {
      s.escape = escapeSlot(s, swap);
      exchange(s, ...swap);
      event(s, 'swap', {ids:swap.slice()});
    }
    s.priorSwap = swap.slice();
    s.orders = copy([...orders, ...s.foe.orders]);
    if (has(s.foe, 'W')) {
      const yellow = s.orders.find(a => roles[a.id].side === 0 && a.c === 'Y');
      if (yellow) {
        s.removed.push({...yellow});
        yellow.c = 'x';
        yellow.t = 0;
      }
      event(s, 'edict', {removed:copy(s.removed)});
    }
    for (const a of s.orders) {
      if (a.c === 'U') {
        const side = roles[a.id].side;
        s.used[side] = true;
        s.usedThis.push(a.id);
        if (!side) raise(s, 'ultimate');
        event(s, 'ultimate', {id:a.id});
      }
      cost(s, a);
      if (roles[a.id].hand.includes(a.c) || a.c === 'U') s.units[a.id].last = a.c;
    }
    s.revealed = true;
    const frames = [0, 0, 0, 0];
    s.shown = {blind:false, frames, cards:s.foe.orders.map(a => {
      if (attack(a)) frames[a.t]++;
      return {...publicOrder(s, a), p:s.units[a.id].p};
    })};
    event(s, 'reveal', {orders:s.orders.map(a => publicOrder(s, a))});
  }
  function commit(s, p) {
    check(s.phase === 'plan', '不在规划阶段，拒绝重复提交');
    const pool = plans(s);
    s.draft = legalPlan(pool, p);
    s.initial = copy(s.draft);
    if (has(s.draft, 'S')) {
      s.info = intel(s, true);
      event(s, 'listen', {info:copy(s.info)});
      // 有无可替换项都允许确认原案，快进不能越过这个查看点。
      s.choice = pool.filter(x => has(x, 'S') && x.swap.join() === s.draft.swap.join() &&
        x.orders.every((a,i) => (a.c === '-') === (s.draft.orders[i].c === '-')) &&
        x.orders.filter((a,i) => !same(a, s.draft.orders[i])).length <= 1);
      s.phase = 'listen';
      return;
    }
    finalize(s);
  }
  function choose(s, value) {
    if (s.phase === 'listen') {
      const edited = s.choice.find(p => key(p) === value);
      check(edited, '监听只能改另一人的一条普通指令或保留原案');
      s.inputs.push(value);
      event(s, 'edit', {before:key(s.draft), after:value});
      s.draft = copy(edited);
      finalize(s);
      return;
    }
    chooseRefresh(s, value);
  }

  // 先分配同拍的有限防御，再按批扣血，最后统一判死。
  const actions = (s, c) => s.orders.filter(a => a.c === c && s.units[a.id].hp > 0);
  function damage(s, hits) {
    if (!hits.length) return;
    const batch = ++s.batch, totals = new Map();
    for (const hit of hits) {
      totals.set(hit.id, (totals.get(hit.id) || 0) + hit.n);
      event(s, 'hit', {...hit, batch});
    }
    for (const [id, n] of totals) {
      const u = s.units[id];
      s.lost += Math.min(u.hp, n);
      u.hp = Math.max(0, u.hp - n);
    }
    for (const id of totals.keys()) if (!s.units[id].hp) event(s, 'death', {id, batch});
  }
  function guard(s, victim) {
    return s.guards.find(g => {
      const u = s.units[g.id];
      return !g.spent && u.hp && victim.side === u.side &&
        (victim.p === u.p || (g.wide && victim.p === u.p + 1));
    });
  }
  function counter(s, defender, attacker, hits) {
    const id = defender.id;
    hits.push({id:attacker.id, n:1, by:id, source:'counter'});
    defender.parried = s.round;
    if (!defender.side) raise(s, 'counter');
    if (id === 'I') {
      attacker.marked = s.round + 1;
      event(s, 'interrogation', {id:attacker.id, active:attacker.marked, private:true});
    }
    if (id === 'S' && !s.firstCounter) {
      s.firstCounter = true;
      s.rewards.unshift({id, team:true});
    }
    s.rewards.push({id, team:false});
  }
  function red(s) {
    for (const {id} of actions(s, 'B')) {
      const wide = id === 'C' || id === 'W';
      s.guards.push({id, wide, spent:false});
      event(s, 'stance', {id, wide});
    }
    const hits = [];
    const shots = actions(s, 'R').sort((a,b) => a.t - b.t ||
      s.units[a.id].hp - s.units[b.id].hp || ids.indexOf(a.id) - ids.indexOf(b.id));
    for (const a of shots) {
      const u = s.units[a.id], v = target(s, a);
      if (!v) continue;
      const tile = cell(s, v.side, v.p), covered = !!tile.cover;
      event(s, 'shot', {id:u.id, t:a.t, victim:v.id});
      if (covered) {
        event(s, 'layer', {id:v.id, left:--tile.cover.hp});
        if (tile.cover.hp) continue;
        tile.cover = null;
      }
      const g = guard(s, v);
      if (g) {
        g.spent = true;
        const riposte = g.id === v.id && !covered;
        event(s, 'guard', {id:g.id, protected:v.id, counter:riposte});
        if (riposte) counter(s, v, u, hits);
        continue;
      }
      hits.push({id:v.id, by:u.id, n:1, source:'red'});
      if (s.orders.some(o => o.id === v.id && o.c === 'Y')) {
        if (!covered && !s.down.includes(v.id)) {
          s.down.push(v.id);
          event(s, 'suppress', {id:v.id, by:u.id});
        }
        if (u.id === 'B') s.delays.push({id:v.id, c:'Y', source:'red'});
        if (u.id === 'W') {
          s.redLimitRound = s.round + 1;
          event(s, 'redLimit', {active:s.redLimitRound});
        }
      }
      if (u.id === 'S' && u.p === 3) {
        v.observe = s.round + 1;
        event(s, 'observe', {id:v.id, active:v.observe});
      }
      if (u.id === 'A' && 2 * v.hp <= v.max) banSwap(s, v, 'A');
    }
    damage(s, hits);
  }

  // 0 仅拆掩，1 贴脸，2 中距，3 远距。两层同时破也只减半一次。
  function collision(form, covered, guarded) {
    const demolish = covered && form !== 3;
    const shatter = guarded && form !== 0 && (!covered || demolish);
    const base = form === 1 ? 2 : form === 0 ? 0 : 1;
    const n = covered && !demolish ? 0 : demolish || shatter ? Math.floor(base / 2) : base;
    return {n, demolish, shatter, push:form === 1 && !covered};
  }
  function yellow(s) {
    const hits = [];
    for (const a of actions(s, 'Y')) {
      const u = s.units[a.id], d = u.p + a.t - 1;
      const form = s.down.includes(u.id) && d <= 2 ? (d === 1 ? 2 : 0) : Math.min(3, d);
      cost(s, a, form);
      const v = target(s, a);
      if (!v) continue;
      const tile = cell(s, v.side, v.p), g = guard(s, v);
      const result = collision(form, !!tile.cover, !!g);
      if (result.demolish) {
        const owner = tile.cover.owner;
        tile.cover = null;
        if (owner) s.delays.push({id:owner, c:'K', source:'cover'});
        if (u.id === 'I') removeWire(s, 1, a.t, 'dismantle');
      }
      if (result.shatter) {
        g.spent = true;
        s.delays.push({id:g.id, c:'B', source:'shatter'});
        if (!u.side) raise(s, 'shatter');
      }
      if (form === 1 && !u.side) raise(s, 'close');
      if (result.push) s.pushes.push({by:u.id, id:v.id});
      event(s, 'yellow', {by:u.id, id:v.id, form, d, ...result});
      if (result.n) hits.push({id:v.id, n:result.n, by:u.id, source:'yellow'});
    }
    damage(s, hits);
  }
  function cleanup(s) {
    expire(s);
    s.guards = [];
    delayClocks(s);
    if (s.read) {
      s.alert = 0;
      s.read = false;
      event(s, 'resetAlert');
    }
    const allies = live(s, 0).length, enemies = live(s, 1).length;
    s.idle = !s.lost && allies + enemies <= 4 ? s.idle + 1 : 0;
    event(s, 'idle', {count:s.idle, warning:s.idle === 2, lost:s.lost});
    if (!allies || !enemies) {
      s.result = allies ? 'win' : enemies ? 'loss' : 'draw';
      s.phase = 'finished';
      s.choice = null;
      s.rewards = [];
      event(s, 'result', {result:s.result});
      closeRound(s);
      return;
    }
    settle(s);
  }
  function step(s) {
    check(s.phase === 'resolve' && s.beat < 4, '等待选择或本轮已结束');
    const start = s.events.length;
    s.beat++;
    event(s, 'beat');
    if (s.beat === 1) black(s);
    if (s.beat === 2) red(s);
    if (s.beat === 3) { yellow(s); displace(s); }
    if (s.beat === 4) cleanup(s);
    return copy(s.events.slice(start).map(publicEvent).filter(Boolean));
  }
  function skip(s) {
    while (s.phase === 'resolve') step(s);
    return s.phase;
  }


  // 装置跟槽。取走雷后才登记爆炸。同批的换入者分配完伤害再检查连锁。
  function explode(s, side, t, hits, reason) {
    const tile = cell(s, side, t), m = tile.mine;
    if (!m) return null;
    tile.mine = null;
    const v = at(s, side, t), n = m.field && reason === 'end' ? 1 : 2;
    if (v) hits.push({id:v.id, n, by:m.id, source:'mine', reason});
    event(s, 'explosion', {side, t, reason, by:m.id, field:!!m.field, placed:m.round,
      victim:v?.id || null, n:v ? n : 0});
    return m;
  }
  function removeWire(s, side, t, reason) {
    const tile = cell(s, side, t);
    if (tile.wire) {
      tile.wire = null;
      event(s, 'wireRemoved', {side, t, reason});
    }
  }
  function fortify(tile, id) {
    if (tile.cover) tile.cover.hp = tile.cover.max;
    else tile.cover = {hp:3, max:3, owner:id};
  }
  const builder = id => id === 'C' || id === 'W';
  function deploy(s, a) {
    const {id, t} = a, side = s.units[id].side;
    const tile = cell(s, builder(id) ? side : 1 - side, t);
    let ok = true;
    if (builder(id)) {
      ok = !tile.mine && !tile.wire;
      if (ok) fortify(tile, id);
    } else if (id === 'I') {
      s.jam = {t, round:s.round + 1};
    } else if (id === 'S') {
      ok = !tile.cover && !tile.wire;
      if (ok) tile.wire = {round:s.round, known:false};
    } else {
      ok = !tile.cover && !tile.mine;
      if (ok) tile.mine = {id, round:s.round, known:side === 1 && identified(s, id)};
    }
    event(s, 'deploy', {id, t, ok, hidden:concealed(a) && !identified(s, id)});
  }
  function black(s) {
    const hits = [];
    specialsFirst(s, hits);
    const regular = actions(s, 'K').sort((a,b) => Number(builder(b.id)) - Number(builder(a.id)));
    for (const a of regular) deploy(s, a);
    damage(s, hits);
  }
  function push(s, id, reason) {
    const u = s.units[id];
    if (!u.hp || u.p === 3) return false;
    const v = at(s, u.side, u.p + 1), hits = [], next = [];
    if (v) exchange(s, id, v.id);
    else u.p++;
    event(s, 'push', {id, to:u.p, displaced:v?.id || null, reason});
    for (const actor of v ? [u, v] : [u]) {
      s.moved.push(actor.id);
      const m = explode(s, u.side, actor.p, hits, reason);
      if (reason === 'move' && m?.id === 'B') next.push(actor);
    }
    damage(s, hits);
    for (const hit of hits) if (reason !== 'retreat' && !s.units[hit.id].hp) {
      s.stats.mineComboKills++;
      event(s, 'mineComboKill', {id:hit.id, by:hit.by});
    }
    const again = next.find(actor => actor.hp > 0);
    if (again) push(s, again.id, 'chain');
    return true;
  }
  function banSwap(s, u, by) {
    u.ban = s.round + 1;
    event(s, 'ban', {id:u.id, by, active:u.ban});
  }
  function displace(s) {
    let retreat = false;
    for (const {by, id} of s.pushes) if (push(s, id, 'move')) {
      if (by === 'W') banSwap(s, s.units[id], by);
      if (by === 'A') retreat = true;
    }
    if (retreat && !s.moved.includes('A')) push(s, 'A', 'retreat');
  }
  function expire(s) {
    const hits = [];
    for (const side of sides) for (const t of positions) {
      const tile = cell(s, side, t);
      if (tile.mine && tile.mine.round < s.round) explode(s, side, t, hits, 'end');
      if (tile.wire && tile.wire.round + 2 <= s.round) removeWire(s, side, t, 'end');
    }
    damage(s, hits);
  }


  // 两队同轮解锁。镇压只做规则书 9.2 的公开资格校验，核心不对合格方案评分。
  function unlock(s) {
    return s.round > 1 && (s.unlocked || s.round >= 4 ||
      ids.some(id => s.units[id].hp * 2 <= s.units[id].max));
  }
  const available = (s, side) => unlock(s) && !s.used[side];
  function edict(s) {
    const team = live(s, 0), front = at(s, 0, 1), pairs = [];
    const options = team.map(u => [...'RYB'].filter(c => ready(s, u, c) && targets(s, u, c).length));
    const protectedTeam = options.some((a,i) => options.some((b,j) =>
      i !== j && a.some(c => b.some(d => d !== c))));
    const yellows = team.filter(u => ready(s, u, 'Y') && targets(s, u, 'Y').length);
    for (const u of yellows) for (const t of targets(s, u, 'Y')) {
      const target = at(s, 1, t);
      if (!target) continue;
      const d = u.p + t - 1;
      let score = d === 1 ? 3 : d === 2 ? 1.5 : 0.6;
      if (d <= 2 && cell(s, 1, t).cover) score += 1.4;
      if (target.hp <= 2) score += 1.35;
      if (![...'RBK'].some(c => ready(s, u, c))) score += 1.7;
      if (t === 1 && front && front.ban < s.round && u.ban < s.round) score = Math.max(score, 2.4);
      pairs.push({id:u.id, t, score});
    }
    const threat = Math.max(0, ...pairs.map(p => p.score)) + (yellows.length >= 2 ? 0.7 : 0);
    const can = available(s, 1) && s.units.W.hp > 0;
    return {can, pairs, threat, protectedTeam, eligible:can && protectedTeam && threat >= 3};
  }
  function specialsFirst(s, hits) {
    const identity = s.foe.orders.find(a => a.c === 'U' && a.id === 'A');
    if (identity) {
      s.immune = s.units.A.p;
      const partner = at(s, 1, identity.t);
      exchange(s, 'A', partner.id);
      event(s, 'identity', {from:s.immune, to:identity.t, partner:partner.id});
    }
    if (has(s.draft, 'C')) for (const t of positions) {
      const tile = cell(s, 0, t);
      if (tile.mine) event(s, 'disarm', {t, side:0, private:!tile.mine.known});
      tile.mine = null;
      removeWire(s, 0, t, 'fortify');
      fortify(tile, 'C');
      event(s, 'fortify', {t, hp:tile.cover.hp});
    }
    if (has(s.draft, 'B')) for (const t of positions) {
      const tile = cell(s, 1, t);
      explode(s, 1, t, hits, 'field');
      event(s, 'field', {t, replaced:!!tile.cover});
      tile.cover = null;
      tile.mine = {id:'B', round:s.round, known:true, field:true};
    }
  }


  // 只有实际移除工事才消费达标状态。开轮工作副本上的清场早于敌方封存。
  function expose(s) {
    if (live(s).length > 4) s.idle = 0;
    if (s.idle < 3) return;
    const cleared = [];
    for (const u of live(s)) {
      const tile = cell(s, u.side, u.p);
      if (!tile.cover) continue;
      tile.cover = null;
      cleared.push({side:u.side, t:u.p});
    }
    event(s, 'exposure', {count:s.idle, cleared});
    if (cleared.length) s.idle = 0;
  }

  // 只在选择结束或终局时归档。普通回放读取公开事件，裁判复核才按种子重新计算。
  function closeRound(s) {
    // 只结转上轮敌方自己的成功行动。拆掩记封存槽，不能从击退后的站位反推。
    const laid = s.events.find(e => e.type === 'deploy' && e.id === 'A' && e.ok);
    const broke2 = s.events.some(e => e.type === 'yellow' && e.demolish &&
      roles[e.by].side === 1 && s.foe.orders.some(a => a.id === e.by && a.t === 2));
    s.coordination = {round:s.round, laid:laid ? laid.t : 0, broke2};
    s.history.push(copy({round:s.round, foe:s.foe, edict:s.edict, initial:s.initial,
      final:s.draft, removed:s.removed, inputs:s.inputs, events:s.events, idle:s.idle, result:s.result,
      ...(s.decision ? {decision:s.decision} : {})}));
  }
  function replay(s) {
    return copy(s.history.map(r => ({round:r.round, result:r.result,
      events:r.events.map(publicEvent).filter(Boolean)})));
  }
  // 裁判工具专用。普通日志、视图与 replay 永远不用此接口。
  function inspectAI(s) {
    return s.decision ? copy(s.decision) : null;
  }
  function audit(s) {
    const count = s.history.filter(r => r.decision).length;
    const decisionSource = !count ? 'external' : count === s.history.length ? 'ai' : 'mixed';
    return copy({version, seed:s.seed, decisionSource, aiVersion:count ? aiVersion : null, rounds:s.history});
  }
  function reproduce(record, initial = create(record.seed)) {
    const legacy = record.version === '3.0-alpha.1';
    check((legacy || record.version === version) &&
      (initial.version === version || initial.version === record.version), '回放规则版本不一致');
    check(record.seed === initial.seed, '回放种子不一致');
    const recorded = record.rounds.filter(r => r.decision).length;
    const origin = !recorded ? 'external' : recorded === record.rounds.length ? 'ai' : 'mixed';
    check(record.decisionSource === origin, '回放敌令来源不一致');
    const s = copy(initial);
    s.version = version;
    for (const r of record.rounds) {
      check(s.round === r.round, '回放轮次不连续');
      if (r.decision) {
        check(!legacy && record.aiVersion === aiVersion && r.decision.version === aiVersion, '回放 AI 参数版本不一致');
        open(s);
        check(key(s.foe) === key(r.foe), '第 ' + r.round + ' 轮敌令与档案不一致');
      } else open(s, r.foe);
      commit(s, r.initial);
      skip(s);
      for (const value of r.inputs) { choose(s, value); skip(s); }
      check(s.phase === 'ready' || s.phase === 'finished', '回放缺少必要选择');
      check(JSON.stringify(s.history[s.history.length - 1]) === JSON.stringify(r),
        '第 ' + r.round + ' 轮判定与档案不一致');
    }
    return s;
  }


  // 3.0 整队决策。输入限于封存前的敌方视图、合法方案与可重放的随机种子。
  const aiVersion = '3.0-team.1';
  const thresholds = freeze({
    global:4.15, zone:[3.60, 1.65], color:[3.35, 2.50], plan:[2.00, 1.15]
  });
  // 标签互相独立，试选、快进、日志读取都不会消耗随机序列。
  function rollFor(seed, round, label) {
    let x = 2166136261;
    for (const c of seed + '|' + round + '|regular-' + label) {
      x = Math.imul(x ^ c.charCodeAt(0), 16777619);
    }
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }

  // 预测分只参与选招，不能写回结算伤害。按冻结版顺序累加，避免同分时顺序漂移。
  function teamScore(v, p, skills, reasons) {
    const slots = v.slots[0], own = v.slots[1], heroes = live(v, 0);
    const hero = t => heroes.find(u => u.p === t);
    const likelyShot = t => heroes.some(u => ready(v, u, 'R') && roles[u.id].range.includes(t));
    const aim = [0,0,0,0], redCount = [0,0,0,0], hit = [0,0,0,0];
    const mid = hero(2), front = hero(1);
    const pushable = front && mid && !slots[1].cover;
    const warden = v.units.W, assassin = v.units.A;
    let score = 0, push = false, mine = 0, break2 = false, defend = false;
    function add(rule, points, id = '', t = 0) {
      score += points;
      if (reasons) reasons.push({rule, points, id, t});
    }
    for (const a of p.orders) {
      const {id, c, t} = a, u = v.units[id], target = hero(t);
      if (attack(a)) {
        const dist = u.p + t - 1, shield = slots[t].cover;
        const close = c === 'Y' && dist === 1;
        const guarded = ready(v, target, 'B') ||
          (v.units.C.p === t - 1 && ready(v, v.units.C, 'B'));
        let expected = close ? 1.7 : 1;
        if (shield) {
          if (c === 'Y' && dist <= 2) {
            add('拆除工事', 1.3 + 0.42 * shield.hp + (id === 'I' ? 0.35 : 0), id, t);
            expected = close ? 0.8 : 0;
            if (t === 2) break2 = true;
          } else if (c === 'R') {
            add('消耗耐久', 0.65, id, t);
            expected = shield.hp === 1 ? 1 : 0;
          } else expected = 0;
        } else if (c === 'R') {
          if (guarded) add('可能挡红', -0.65, id, t);
          if (ready(v, target, 'Y')) add('可压制黄牌', id === 'W' ? 1.05 : 0.45, id, t);
          if (target.hp * 2 <= target.max && id === 'A') add('猎杀残血', 0.55, id, t);
        } else {
          if (close) push = true;
          if (guarded) add('黄牌破架招', 0.50, id, t);
          if (dist <= 2 && !own[u.p].cover && likelyShot(u.p)) add('黄牌易受压制', -0.82, id, t);
        }
        if ((id === 'W' && t === 1) || (id === 'A' && t === 3)) add('惯常攻击槽', 0.42, id, t);
        add('预期伤害与残血压力', expected * 1.9 + 0.17 * (target.max - target.hp), id, t);
        aim[t] += expected;
        hit[t]++;
        redCount[t] += Number(c === 'R');
      } else if (c === 'B') {
        const exposed = !own[u.p].cover && likelyShot(u.p);
        if (id === 'W') defend = true;
        add('架招自保', exposed ? 2.05 : 0.55, id, u.p);
        if (u.hp <= 2) add('低血防守', 0.8, id, u.p);
        if (id === 'W' && u.p < 3 && likelyShot(u.p + 1) && !own[u.p + 1].cover) {
          add('掩护后方', 0.4, id, u.p + 1);
        }
      } else if (c === 'K') {
        if (id === 'W') {
          const buddy = at(v, 1, t);
          add('建造或修复', (own[t].cover ? 0.95 : 2.1) + (buddy && buddy.hp <= 2 ? 0.95 : 0), id, t);
          if (own[t].mine || own[t].wire) add('已知装置冲突', -1.6, id, t);
        } else if (id === 'A') {
          mine = t;
          add('布雷压力', 2.12 + (target.hp <= 2 ? 0.6 : 0) + (t === 3 ? 0.16 : 0), id, t);
        } else add('信号干扰', 0.88 + (v.alert === 2 ? 0.3 : 0), id, t);
      } else if (c === 'U') {
        add(roles[id].cards.U, skills[id].score, id, t);
      }
    }
    for (const t of positions) {
      const target = hero(t);
      if (!target) continue;
      if (aim[t] >= target.hp) add('预计击杀', 2.35, '', t);
      if (hit[t] >= 2) {
        const excess = target.hp === 1 && !slots[t].cover;
        add(excess ? '集火溢出' : '集中火力', excess ? -0.6 : 1.0, '', t);
      }
      if (slots[t].cover && redCount[t] >= slots[t].cover.hp) add('红牌穿掩', 0.95, '', t);
    }
    const trap = t => mine === t || slots[t].mine?.id === 'A';
    if (push && ((mid && trap(1)) || trap(2))) add('击退触雷', 2.05);
    const canPushNext = warden.hp > 0 && warden.ready.Y <= v.round + 1;
    if (pushable && !push && mine === 1 && canPushNext && warden.p === 1) add('预埋前排雷', 0.85);
    if (break2 && mid && assassin.hp > 0 && assassin.ready.K <= v.round + 1 && !mine) {
      add('拆中路准备布雷', 0.92);
    }
    const previous = v.coordination;
    if (previous.broke2 && mine === 2) add('接续中路拆掩布雷', 1.48, 'A', 2);
    if (previous.laid && push && slots[previous.laid].mine?.id === 'A') {
      add('接续上轮布雷击退', 1.1, '', previous.laid);
    }
    if (defend && mine && pushable && canPushNext) add('防守掩护布雷', 0.45);
    return score;
  }

  // 等效干扰目标先合并。降序后每个分组的首项就是该组最高分。
  function familyTag(p) {
    return p.orders.map(a => a.id === 'I' && a.c === 'K' ? 'IK' : signature(a)).join('.');
  }
  function groupByAttack(entries, includeColor) {
    const groups = new Map();
    for (const row of entries) {
      const label = row.members[0].orders.filter(attack)
        .map(a => includeColor ? a.t + a.c : a.t).sort().join('');
      if (!groups.has(label)) groups.set(label, {label, value:row.value, entries:[]});
      groups.get(label).entries.push(row);
    }
    return [...groups.values()];
  }
  function drawGroup(groups, label, roll, draws) {
    const [gap, temperature] = thresholds[label];
    const best = groups[0].value;
    const options = groups.map(g => ({
      label:g.label, value:g.value, multiplier:g.multiplier || 1,
      weight:g.value >= best - gap ? Math.exp((g.value - best) / temperature) * (g.multiplier || 1) : 0
    }));
    const total = options.reduce((sum, o) => sum + o.weight, 0);
    let point = roll * total, take = 0;
    for (let i = 0; i < options.length; i++) {
      if (!options[i].weight) continue;
      take = i;
      point -= options[i].weight;
      if (point < 0) break;
    }
    draws.push({label, gap, temperature, roll, options, take});
    return groups[take];
  }
  // 在开轮快照上完成预测。last 只由最终揭示的有效指令更新，整备、撤黄不覆盖它。
  function signals(v) {
    const track = [], mark = [], jam = [], forecast = [];
    for (const u of live(v, 0)) {
      if (v.read && v.priorSwap.includes(u.id)) track.push(u.p);
      if (!/^[RYBKU]$/.test(u.last)) continue;
      const individual = u.marked === v.round;
      const targeted = v.jam?.round === v.round && v.jam.t === u.p;
      if (individual) mark.push(u.p);
      if (targeted) jam.push(u.p);
      if (!individual && !targeted) continue;
      const canYellow = ready(v, u, 'Y');
      const guard = ready(v, u, 'B') && (u.last === 'B' || !canYellow);
      const expect = guard ? 'guard' : canYellow ? 'yellow' : 'open';
      const strength = 'RYB'.includes(u.last) ? 1 : 0.65;
      forecast.push({id:u.id, p:u.p, last:u.last, expect, strength});
    }
    return {read:v.read, track, mark, jam, forecast, active:!!(v.read || forecast.length)};
  }
  function correction(v, p, ctx) {
    let preference = 0, tracking = 0, prediction = 0;
    const counted = new Set(), best = new Map();
    for (const a of p.orders) {
      if (!attack(a)) continue;
      const {id, t, c} = a, victim = at(v, 0, t);
      const wall = v.slots[0][t].cover, near = v.units[id].p + t <= 3;
      // 只减去两倍原职业偏好，不动生存、击杀、协同分。
      if (ctx.read) {
        if ((id === 'W' && t === 1) || (id === 'A' && t === 3)) preference -= 2 * 0.42;
        if (id === 'A' && c === 'R' && !wall && 2 * victim.hp <= victim.max) preference -= 2 * 0.55;
        if (id === 'I' && c === 'Y' && wall && near) preference -= 2 * 0.35;
        if (ctx.track.includes(t) && !counted.has(t)) {
          counted.add(t);
          tracking += 0.75;
        }
      }
      const f = ctx.forecast.find(x => x.p === t);
      if (!f) continue;
      let delta = 0.32;
      if (wall) delta = c === 'Y' && near ? 0.40 : c === 'R' ? 0.12 : 0;
      else if (f.expect === 'guard') delta = c === 'R' ? -0.52 : 0.58;
      else if (f.expect === 'yellow') delta = c === 'R' ? 0.66 : 0.15;
      const change = delta * f.strength;
      // 一个角色只贡献一次。集火时比较绝对值，相同取先出现者。
      if (!best.has(t) || Math.abs(change) > Math.abs(best.get(t))) best.set(t, change);
    }
    for (const value of best.values()) prediction += value;
    return {preference, tracking, prediction, total:preference + tracking + prediction};
  }

  // 资格与战术分分开。三种杀手锏只作为完整方案的一部分参加同一轮抽样。
  function skillReport(v, pool, gate) {
    const skills = {};
    for (const id of ['W','I','A']) {
      const u = v.units[id], count = pool.filter(p => has(p, id)).length;
      const blocked = [];
      if (!u.hp) blocked.push('已阵亡');
      if (!v.unlocked) blocked.push('未解锁');
      if (v.used[1]) blocked.push('机会已用');
      if (id === 'A' && !targets(v, u, 'U').length) blocked.push('没有互换对象');
      if (id === 'W') {
        if (!gate.protectedTeam) blocked.push('缺少异人异色行动');
        if (gate.threat < 3) blocked.push('黄牌威胁低于 3');
      }
      const score = id === 'A' ? (u.hp <= 2 ? 3.45 : 1.0) :
        id === 'I' ? (v.round <= 5 ? 1.85 : 1.25) : Math.min(3.2, 1.35 + 0.4 * gate.threat);
      skills[id] = {count, score:count ? score : null, blocked};
    }
    return skills;
  }
  function enemyDecision(v, pool, seed, gate) {
    const rows = [], draws = [], families = new Map();
    const skills = skillReport(v, pool, gate);
    const ctx = signals(v);
    const roll = label => rollFor(seed, v.round, label);
    for (const p of pool) {
      const base = teamScore(v, p, skills);
      const extra = ctx.active ? correction(v, p, ctx) : {total:0};
      const value = base + extra.total;
      const label = familyTag(p);
      rows.push({key:key(p), base, ...extra, value});
      const old = families.get(label);
      if (!old || old.value < value) families.set(label, {label, value, members:[p]});
      else if (old.value === value) old.members.push(p);
    }
    const ranked = [...families.values()].sort((a,b) => b.value - a.value);
    const cutoff = ranked[0].value - thresholds.global;
    const kept = ranked.filter(x => x.value >= cutoff);
    const zones = groupByAttack(kept, false);
    if (v.round === 1) for (const zone of zones) {
      const types = groupByAttack(zone.entries, true);
      if (types.filter(t => t.value >= zone.value - thresholds.color[0]).length >= 2) zone.multiplier = 4;
    }
    const zone = drawGroup(zones, 'zone', roll('zone'), draws);
    const color = drawGroup(groupByAttack(zone.entries, true), 'color', roll('color'), draws);
    const family = drawGroup(color.entries, 'plan', roll('plan'), draws);
    const targetRoll = roll('target'), take = Math.floor(targetRoll * family.members.length);
    const plan = family.members[take], reasons = [];
    teamScore(v, plan, skills, reasons);
    const adjustment = correction(v, plan, ctx);
    for (const [name, rule] of [['preference','识破反转偏好'], ['tracking','追踪上轮换位'], ['prediction','审讯或干扰预测']]) {
      if (adjustment[name]) reasons.push({rule, points:adjustment[name]});
    }
    const target = {roll:targetRoll, options:family.members.map(key), take};
    const selected = key(plan);
    const decision = {
      version:aiVersion, seed, round:v.round, globalGap:thresholds.global, gate, skills, coordination:v.coordination, ctx,
      rows, cutoff, families:ranked.length, kept:kept.length, draws, target,
      filters:{beforeGate:pool.length + gate.filtered, rejectedEdict:gate.filtered,
        legal:pool.length, equivalent:pool.length - ranked.length, belowCutoff:ranked.length - kept.length},
      selected, score:family.value, reasons,
      standby:plan.orders.filter(a => a.c === '-').map(a => a.id),
      ultimate:plan.orders.find(a => a.c === 'U')?.id || null
    };
    return {plan, decision};
  }

  DD.V3 = Object.freeze({
    version, aiVersion, roles, create,
    plans, preview, key,
    view, log,
    open, commit, step, skip, choose,
    edict,
    replay, inspectAI, audit, reproduce
  });
})(typeof window === 'undefined' ? globalThis : window);
