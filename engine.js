(function (root, factory) {
  const engine = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = engine;
  if (root) root.SeatingEngine = engine;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const SEARCH_MS = 250;
  const OPTIMIZE_MS = 75;
  const MAX_NODES = 20000;
  const MAX_SWAPS = 4000;
  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const validId = value => (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value));
  const keyOf = value => String(value);

  function prepare(state) {
    const errors = [];
    const rooms = new Map(), items = new Map(), students = new Map(), ruleIds = new Set();
    const seats = [], people = [], rules = [];
    if (!isObject(state)) return { errors: ['Tilstanden må være et objekt.'] };
    for (const [field, label] of [['rooms', 'Rom'], ['students', 'Elever'], ['rules', 'Regler']]) {
      if (!Array.isArray(state[field])) errors.push(label + ' må være en liste.');
    }
    if (state.history !== undefined && !Array.isArray(state.history)) errors.push('Historikk må være en liste.');
    if (state.legacyHistoryPairs !== undefined && !isObject(state.legacyHistoryPairs)) {
      errors.push('Eldre parhistorikk må være et objekt.');
    } else if (state.legacyHistoryPairs && Object.keys(state.legacyHistoryPairs).some(key =>
      typeof state.legacyHistoryPairs[key] !== 'number' ||
      !Number.isFinite(state.legacyHistoryPairs[key]) || state.legacyHistoryPairs[key] < 0)) {
      errors.push('Eldre parhistorikk må inneholde endelige tall som ikke er negative.');
    }
    if (errors.length) return { errors };

    state.rooms.forEach((room, ri) => {
      if (!isObject(room) || !validId(room.id)) {
        errors.push('Rom ' + (ri + 1) + ' har ugyldig ID.');
        return;
      }
      const roomKey = keyOf(room.id);
      if (rooms.has(roomKey)) errors.push('Duplikat rom-ID: ' + roomKey + '.');
      else rooms.set(roomKey, room);
      if (!Array.isArray(room.items)) {
        errors.push('Rom ' + roomKey + ' må ha en liste med elementer.');
        return;
      }
      const positions = new Set();
      room.items.forEach((item, ii) => {
        if (!isObject(item) || !validId(item.id)) {
          errors.push('Element ' + (ii + 1) + ' i rom ' + roomKey + ' har ugyldig ID.');
          return;
        }
        const itemKey = keyOf(item.id);
        if (items.has(itemKey)) errors.push('Duplikat element-ID: ' + itemKey + '.');
        else items.set(itemKey, item);
        if (!['seat', 'board', 'door', 'window'].includes(item.type)) {
          errors.push('Element ' + itemKey + ' har ugyldig type.');
          return;
        }
        if (item.type !== 'seat') return;
        if (!Number.isSafeInteger(item.x) || !Number.isSafeInteger(item.y)) {
          errors.push('Plass ' + itemKey + ' må ha heltall som rutenettkoordinater.');
        } else {
          const position = item.x + ',' + item.y;
          if (positions.has(position)) errors.push('Flere plasser på samme posisjon i rom ' + roomKey + ': ' + position + '.');
          positions.add(position);
        }
        if ((item.zone != null && typeof item.zone !== 'string') ||
            (item.table != null && typeof item.table !== 'string')) {
          errors.push('Plass ' + itemKey + ' må ha tekstverdier for sone og bord.');
        }
        seats.push({ id: item.id, key: itemKey, room: roomKey, x: item.x, y: item.y,
          zone: item.zone || '', table: item.table || '' });
      });
    });
    state.students.forEach((student, i) => {
      if (!isObject(student) || !validId(student.id)) {
        errors.push('Elev ' + (i + 1) + ' har ugyldig ID.');
        return;
      }
      const key = keyOf(student.id);
      if (students.has(key)) errors.push('Duplikat elev-ID: ' + key + '.');
      else {
        const gender = student.gender === undefined ? 'unspecified' : student.gender;
        if (!['boy', 'girl', 'unspecified'].includes(gender)) errors.push('Elev ' + key + ' har ugyldig kjønn.');
        students.set(key, people.length);
        people.push({ id: student.id, key, name: student.name || key, gender });
      }
    });
    const seatById = new Map(seats.map((seat, i) => [seat.key, i]));
    state.rules.forEach((rule, i) => {
      if (!isObject(rule) || !validId(rule.id)) {
        errors.push('Regel ' + (i + 1) + ' har ugyldig ID.');
        return;
      }
      const id = keyOf(rule.id);
      if (ruleIds.has(id)) errors.push('Duplikat regel-ID: ' + id + '.');
      ruleIds.add(id);
      let valid = true;
      const reject = message => { errors.push('Regel ' + id + ': ' + message + '.'); valid = false; };
      const sourceIds = rule.students === undefined ? [rule.student] : rule.students;
      if (!Array.isArray(sourceIds) || !sourceIds.length) reject('må ha minst én elev');
      const sources = [];
      const sourceKeys = new Set();
      if (Array.isArray(sourceIds)) sourceIds.forEach(sourceId => {
        if (!validId(sourceId) || !students.has(keyOf(sourceId))) reject('ukjent elev');
        else if (sourceKeys.has(keyOf(sourceId))) reject('samme elev er valgt flere ganger');
        else {
          sourceKeys.add(keyOf(sourceId));
          sources.push(students.get(keyOf(sourceId)));
        }
      });
      if (!['location', 'student'].includes(rule.kind)) reject('ugyldig regeltype');
      if (!['with', 'not'].includes(rule.relation)) reject('ugyldig relasjon');
      if (!['required', 'preferred'].includes(rule.strength)) reject('ugyldig styrke');
      if (rule.kind === 'location') {
        if (!['room', 'zone', 'seat'].includes(rule.scope)) reject('ugyldig stedsområde');
        else if (rule.scope === 'room' && (!validId(rule.target) || !rooms.has(keyOf(rule.target)))) reject('ukjent rom');
        else if (rule.scope === 'seat' && (!validId(rule.target) || !seatById.has(keyOf(rule.target)))) reject('ukjent plass');
        else if (rule.scope === 'zone' && (typeof rule.target !== 'string' || !rule.target ||
          !seats.some(seat => seat.zone === rule.target))) reject('ukjent sone');
      } else if (rule.kind === 'student') {
        if (!['room', 'table', 'neighbor'].includes(rule.scope)) reject('ugyldig elevområde');
        if (!validId(rule.target) || !students.has(keyOf(rule.target))) reject('ukjent målelev');
        else if (sources.some(source => source === students.get(keyOf(rule.target)))) reject('en elev kan ikke velge seg selv');
      }
      if (valid) sources.forEach(student => rules.push({ id, student, kind: rule.kind,
        target: rule.kind === 'student' ? students.get(keyOf(rule.target)) : keyOf(rule.target),
        relation: rule.relation, scope: rule.scope, strength: rule.strength }));
    });
    return { errors, seats, seatById, people, students, rules, history: state.history || [],
      legacyHistoryPairs: state.legacyHistoryPairs || {} };
  }

  function matches(scope, a, b) {
    if (a.room !== b.room) return false;
    if (scope === 'room') return true;
    if (scope === 'table') return !!a.table && a.table === b.table;
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
  }

  function satisfies(rule, a, b) {
    let matched;
    if (rule.kind === 'student') matched = matches(rule.scope, a, b);
    else if (rule.scope === 'room') matched = a.room === rule.target;
    else if (rule.scope === 'seat') matched = a.key === rule.target;
    else matched = a.zone === rule.target;
    return rule.relation === 'with' ? matched : !matched;
  }

  function describe(rule, model) {
    const person = String(model.people[rule.student].name);
    const target = rule.kind === 'student' ? String(model.people[rule.target].name) : rule.target;
    const scopes = { room: 'rom', zone: 'sone', seat: 'plass', table: 'bord', neighbor: 'naboplass' };
    return (rule.strength === 'required' ? 'Påkrevd' : 'Ønsket') + ' regel ' + rule.id +
      ' er brutt: ' + person + ' skal ' + (rule.relation === 'with' ? 'være med/på ' : 'ikke være med/på ') +
      target + ' (' + scopes[rule.scope] + ').';
  }

  function readAssignment(model, assignment, errors) {
    const positions = Array(model.people.length).fill(-1);
    const seenPeople = new Set();
    if (!isObject(assignment)) {
      errors.push('Plasseringen må være et objekt som kobler plass-ID-er til elev-ID-er.');
      return positions;
    }
    Object.keys(assignment).forEach(seatKey => {
      const seat = model.seatById.get(seatKey);
      const value = assignment[seatKey];
      const person = validId(value) ? model.students.get(keyOf(value)) : undefined;
      if (seat === undefined) errors.push('Plasseringen viser til ukjent plass: ' + seatKey + '.');
      if (person === undefined) errors.push('Plasseringen viser til ukjent elev: ' + String(value) + '.');
      if (person !== undefined) {
        if (seenPeople.has(person)) errors.push('Elev ' + model.people[person].key + ' er plassert flere ganger.');
        if (seat !== undefined && positions[person] === -1) positions[person] = seat;
        seenPeople.add(person);
      }
    });
    positions.forEach((seat, i) => {
      if (seat === -1) errors.push('Elev ' + model.people[i].key + ' er ikke plassert.');
    });
    return positions;
  }

  function ruleViolations(model, positions) {
    return model.rules.filter(rule => {
      const a = positions[rule.student];
      const b = rule.kind === 'student' ? positions[rule.target] : -1;
      return a !== -1 && (rule.kind !== 'student' || b !== -1) &&
        !satisfies(rule, model.seats[a], b === -1 ? null : model.seats[b]);
    });
  }

  function validate(state, assignment) {
    const model = prepare(state);
    if (model.errors.length) return model.errors;
    const errors = [];
    const positions = readAssignment(model, assignment, errors);
    return errors.concat(ruleViolations(model, positions).map(rule => describe(rule, model)));
  }

  function historyData(model) {
    const seatCounts = new Map(), pairCounts = new Map();
    model.history.forEach(snapshot => {
      if (!isObject(snapshot) || !isObject(snapshot.assignment)) return;
      const oldSeats = new Map();
      if (Array.isArray(snapshot.rooms)) snapshot.rooms.forEach(room => {
        if (!isObject(room) || !validId(room.id) || !Array.isArray(room.items)) return;
        room.items.forEach(item => {
          if (isObject(item) && item.type === 'seat' && validId(item.id)) {
            oldSeats.set(keyOf(item.id), { room: keyOf(room.id), x: item.x, y: item.y, table: item.table || '' });
          }
        });
      });
      const previous = [];
      Object.keys(snapshot.assignment).forEach(seatKey => {
        const id = snapshot.assignment[seatKey];
        const person = validId(id) ? model.students.get(keyOf(id)) : undefined;
        if (person === undefined) return;
        const k = person + ':' + seatKey;
        seatCounts.set(k, (seatCounts.get(k) || 0) + 1);
        if (oldSeats.has(seatKey)) previous.push({ person, seat: oldSeats.get(seatKey) });
      });
      for (let i = 0; i < previous.length; i++) for (let j = i + 1; j < previous.length; j++) {
        const a = previous[i], b = previous[j];
        if (a.person === b.person) continue;
        const key = Math.min(a.person, b.person) + ':' + Math.max(a.person, b.person);
        let counts = pairCounts.get(key);
        if (matches('table', a.seat, b.seat) || matches('neighbor', a.seat, b.seat)) {
          if (!counts) { counts = { table: 0, neighbor: 0 }; pairCounts.set(key, counts); }
          if (matches('table', a.seat, b.seat)) counts.table++;
          if (matches('neighbor', a.seat, b.seat)) counts.neighbor++;
        }
      }
    });
    const names = new Map();
    model.people.forEach(person => {
      const name = String(person.name);
      names.set(name, (names.get(name) || 0) + 1);
    });
    for (let i = 0; i < model.people.length; i++) for (let j = i + 1; j < model.people.length; j++) {
      const a = String(model.people[i].name), b = String(model.people[j].name);
      if (names.get(a) !== 1 || names.get(b) !== 1) continue;
      const legacyKey = [a, b].sort().join('|');
      if (!hasOwn(model.legacyHistoryPairs, legacyKey)) continue;
      const key = i + ':' + j;
      let counts = pairCounts.get(key);
      if (!counts) { counts = { table: 0, neighbor: 0 }; pairCounts.set(key, counts); }
      counts.table += model.legacyHistoryPairs[legacyKey];
    }
    return { seatCounts, pairCounts };
  }

  function generate(state) {
    const model = prepare(state);
    if (model.errors.length) return { assignment: null, warnings: [], error: model.errors.join(' ') };
    const n = model.people.length, m = model.seats.length;
    if (n > m) return { assignment: null, warnings: [], error: 'Det er ikke nok plasser til alle elevene.' };
    const required = model.rules.filter(rule => rule.strength === 'required');
    const preferred = model.rules.filter(rule => rule.strength === 'preferred');
    const hardByPerson = Array.from({ length: n }, () => []);
    required.forEach(rule => {
      hardByPerson[rule.student].push(rule);
      if (rule.kind === 'student') hardByPerson[rule.target].push(rule);
    });
    const domains = Array.from({ length: n }, (_, person) => model.seats.map((_, seat) => seat)
      .filter(seat => hardByPerson[person].every(rule => rule.kind !== 'location' ||
        satisfies(rule, model.seats[seat], null))));
    if (domains.some(domain => !domain.length)) {
      return { assignment: null, warnings: [], error: 'De påkrevde reglene kan ikke oppfylles: En elev har ingen tillatt plass.' };
    }
    const history = historyData(model);
    const positions = Array(n).fill(-1), occupied = Array(m).fill(false);
    const deadline = Date.now() + SEARCH_MS;
    let nodes = 0, exhausted = false;
    function allowed(person, seat) {
      for (const rule of hardByPerson[person]) {
        if (rule.kind !== 'student') continue;
        const other = rule.student === person ? rule.target : rule.student;
        if (positions[other] !== -1 && !satisfies(rule, model.seats[seat], model.seats[positions[other]])) return false;
      }
      return true;
    }
    function search(remaining) {
      if (!remaining) return true;
      if (++nodes > MAX_NODES || Date.now() >= deadline) { exhausted = true; return false; }
      let chosen = -1, candidates = null;
      for (let person = 0; person < n; person++) {
        if (Date.now() >= deadline) { exhausted = true; return false; }
        if (positions[person] !== -1) continue;
        const possible = domains[person].filter(seat => !occupied[seat] && allowed(person, seat));
        if (!possible.length) return false;
        if (!candidates || possible.length < candidates.length ||
            (possible.length === candidates.length && hardByPerson[person].length > hardByPerson[chosen].length)) {
          chosen = person;
          candidates = possible;
        }
      }
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      const costs = new Map(candidates.map(seat => {
        let cost = history.seatCounts.get(chosen + ':' + model.seats[seat].key) || 0;
        preferred.forEach(rule => {
          if (rule.student !== chosen && (rule.kind !== 'student' || rule.target !== chosen)) return;
          const other = rule.student === chosen ? rule.target : rule.student;
          if (rule.kind === 'location' ? !satisfies(rule, model.seats[seat], null) :
            positions[other] !== -1 && !satisfies(rule, model.seats[seat], model.seats[positions[other]])) cost += 1000;
        });
        return [seat, cost];
      }));
      candidates.sort((a, b) => {
        return costs.get(a) - costs.get(b);
      });
      for (const seat of candidates) {
        positions[chosen] = seat;
        occupied[seat] = true;
        if (search(remaining - 1)) return true;
        positions[chosen] = -1;
        occupied[seat] = false;
        if (exhausted) return false;
      }
      return false;
    }
    if (!search(n)) return { assignment: null, warnings: [], error: exhausted ?
      'Søkegrensen er nådd; det er ukjent om en løsning finnes. Prøv igjen eller forenkle de påkrevde reglene.' :
      'De påkrevde reglene kan ikke oppfylles med de tilgjengelige plassene.' };

    function score() {
      let violations = 0, balance = 0, repeats = 0;
      preferred.forEach(rule => {
        if (!satisfies(rule, model.seats[positions[rule.student]],
          rule.kind === 'student' ? model.seats[positions[rule.target]] : null)) violations++;
      });
      const genderCounts = new Map();
      let totalBoys = 0, totalGirls = 0;
      positions.forEach((seatIndex, person) => {
        const gender = model.people[person].gender;
        if (gender === 'unspecified') return;
        const seat = model.seats[seatIndex];
        const bucket = seat.room + '\u0000' + (seat.table ? 'table:' + seat.table : 'untabled');
        let counts = genderCounts.get(bucket);
        if (!counts) { counts = { boys: 0, girls: 0 }; genderCounts.set(bucket, counts); }
        if (gender === 'boy') { counts.boys++; totalBoys++; }
        else { counts.girls++; totalGirls++; }
      });
      if (totalBoys && totalGirls) genderCounts.forEach(counts => {
        balance += Math.abs(counts.boys * totalGirls - counts.girls * totalBoys);
      });
      for (let i = 0; i < n; i++) {
        const seat = model.seats[positions[i]];
        repeats += history.seatCounts.get(i + ':' + seat.key) || 0;
        for (let j = i + 1; j < n; j++) {
          const counts = history.pairCounts.get(i + ':' + j);
          if (!counts) continue;
          const other = model.seats[positions[j]];
          if (matches('table', seat, other)) repeats += counts.table;
          if (matches('neighbor', seat, other)) repeats += counts.neighbor;
        }
      }
      return [violations, balance, repeats];
    }
    let best = score();
    const optimizeDeadline = Date.now() + OPTIMIZE_MS;
    const occupants = Array(m).fill(-1);
    positions.forEach((seat, person) => { occupants[seat] = person; });
    for (let attempt = 0; attempt < MAX_SWAPS && Date.now() < optimizeDeadline &&
      (best[0] || best[1] || best[2]) && n && m > 1; attempt++) {
      const person = Math.floor(Math.random() * n);
      const oldSeat = positions[person], newSeat = Math.floor(Math.random() * m);
      if (oldSeat === newSeat) continue;
      const other = occupants[newSeat];
      positions[person] = newSeat;
      if (other !== -1) positions[other] = oldSeat;
      const valid = domains[person].includes(newSeat) && allowed(person, newSeat) &&
        (other === -1 || (domains[other].includes(oldSeat) && allowed(other, oldSeat)));
      const next = valid ? score() : null;
      if (next && (next[0] < best[0] ||
          (next[0] === best[0] && (next[1] < best[1] ||
            (next[1] === best[1] && next[2] < best[2]))))) {
        best = next;
        occupants[newSeat] = person;
        occupants[oldSeat] = other;
      } else {
        positions[person] = oldSeat;
        if (other !== -1) positions[other] = newSeat;
      }
    }
    const assignment = {};
    positions.forEach((seat, person) => {
      Object.defineProperty(assignment, model.seats[seat].key, {
        value: model.people[person].id, enumerable: true, configurable: true, writable: true
      });
    });
    return { assignment, warnings: ruleViolations(model, positions)
      .filter(rule => rule.strength === 'preferred').map(rule => describe(rule, model)), error: null };
  }

  return { generate, validate };
});
