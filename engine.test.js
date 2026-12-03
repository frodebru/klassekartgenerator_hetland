const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const engine = require('./engine.js');

function fixture() {
  return {
    rooms: [{ id: 'r', name: 'Room', items: [
      { id: 's0', type: 'seat', x: 0, y: 0, zone: 'front', table: 'a' },
      { id: 's1', type: 'seat', x: 1, y: 0, zone: 'front', table: 'a' },
      { id: 's2', type: 'seat', x: 2, y: 0, zone: 'back', table: 'b' },
      { id: 's3', type: 'seat', x: 3, y: 0, zone: 'back', table: 'b' }
    ] }],
    students: ['A', 'B', 'C', 'D'].map(name => ({ id: name, name })),
    rules: [], history: []
  };
}
function rule(id, student, kind, target, relation, scope, strength = 'required') {
  return { id, student, kind, target, relation, scope, strength };
}

test('exposes the browser global', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('./engine.js'), 'utf8'), context);
  assert.equal(typeof context.window.SeatingEngine.generate, 'function');
  assert.equal(typeof context.window.SeatingEngine.validate, 'function');
});

test('rejects malformed references, duplicate IDs and positions', () => {
  const state = fixture();
  state.rules.push(rule('bad', 'missing', 'location', 's0', 'with', 'seat'));
  state.rules.push(rule('bad2', 'A', 'student', undefined, 'with', 'neighbor'));
  state.students[0].gender = 'unknown';
  state.rooms[0].items.push({ id: 's0', type: 'seat', x: 0, y: 0 });
  const result = engine.generate(state);
  assert.equal(result.assignment, null);
  assert.match(result.error, /ukjent elev/);
  assert.match(result.error, /ukjent målelev/);
  assert.match(result.error, /ugyldig kjønn/);
  assert.match(result.error, /Duplikat element-ID/);
  assert.match(result.error, /samme posisjon/);
  assert.ok(engine.validate(state, {}).length);
});

test('reports capacity and proven contradictions', () => {
  const state = fixture();
  state.students.push({ id: 'E', name: 'E' });
  assert.match(engine.generate(state).error, /ikke nok plasser/);
  state.students.pop();
  state.rules.push(rule('one', 'A', 'location', 's0', 'with', 'seat'));
  state.rules.push(rule('two', 'A', 'location', 's0', 'not', 'seat'));
  assert.match(engine.generate(state).error, /kan ikke oppfylles/);
  state.rules[1] = rule('two', 'B', 'location', 's0', 'with', 'seat');
  assert.match(engine.generate(state).error, /kan ikke oppfylles/);
});

test('search exhaustion is not reported as impossibility', () => {
  const state = fixture();
  const originalNow = Date.now;
  let time = 0;
  try {
    Date.now = () => { time += 300; return time; };
    const result = engine.generate(state);
    assert.match(result.error, /Søkegrensen.*ukjent/i);
  } finally {
    Date.now = originalNow;
  }
});

test('validates manual swaps and incomplete assignments', () => {
  const state = fixture();
  state.rules.push(rule('seat', 'A', 'location', 's0', 'with', 'seat'));
  state.rules.push(rule('pair', 'A', 'student', 'B', 'with', 'neighbor'));
  state.rules.push(rule('prefer', 'C', 'location', 'back', 'with', 'zone', 'preferred'));
  assert.deepEqual(engine.validate(state, { s0: 'A', s1: 'B', s2: 'C', s3: 'D' }), []);
  const swapped = engine.validate(state, { s0: 'C', s1: 'B', s2: 'A', s3: 'D' });
  assert.ok(swapped.some(message => message.includes('Påkrevd regel seat')));
  assert.ok(swapped.some(message => message.includes('Ønsket regel prefer')));
  const incomplete = engine.validate(state, { s0: 'A' });
  assert.equal(incomplete.filter(message => message.includes('ikke plassert')).length, 3);
  assert.ok(!incomplete.some(message => message.includes('pair')));
  assert.ok(engine.validate(state, { s0: 'A', s1: 'A' }).some(message => message.includes('flere ganger')));
  const duplicateWithUnknownSeat = engine.validate(state, { unknown: 'A', s0: 'A' });
  assert.ok(duplicateWithUnknownSeat.some(message => message.includes('flere ganger')));
  assert.ok(!duplicateWithUnknownSeat.some(message => message.includes('Elev A er ikke plassert')));
});

test('honors required rules and reports unsatisfied preferences', () => {
  const state = fixture();
  state.rules.push(rule('room', 'A', 'location', 'r', 'with', 'room'));
  state.rules.push(rule('table', 'A', 'student', 'B', 'with', 'table'));
  state.rules.push(rule('separate', 'A', 'student', 'C', 'not', 'neighbor'));
  state.rules.push(rule('preferred', 'A', 'location', 'missing-zone', 'not', 'zone', 'preferred'));
  assert.match(engine.generate(state).error, /ukjent sone/);
  state.rules.pop();
  state.rules.push(rule('preferred', 'A', 'location', 'r', 'not', 'room', 'preferred'));
  const result = engine.generate(state);
  assert.equal(result.error, null);
  assert.equal(result.warnings.length, 1);
  assert.deepEqual(engine.validate(state, result.assignment), result.warnings);
});

test('applies one rule to multiple students', () => {
  const state = fixture();
  state.rules.push({ ...rule('group', 'A', 'location', 'front', 'with', 'zone'), students: ['A', 'B'] });
  assert.deepEqual(engine.validate(state, { s0: 'A', s1: 'B', s2: 'C', s3: 'D' }), []);
  assert.ok(engine.validate(state, { s0: 'A', s1: 'C', s2: 'B', s3: 'D' })
    .some(message => message.includes('regel group') && message.includes('B')));

  state.rules[0] = { ...rule('group', 'A', 'student', 'C', 'with', 'neighbor'), students: ['A', 'B'] };
  assert.deepEqual(engine.validate(state, { s0: 'A', s1: 'C', s2: 'B', s3: 'D' }), []);
  assert.ok(engine.validate(state, { s0: 'A', s1: 'C', s2: 'D', s3: 'B' })
    .some(message => message.includes('regel group') && message.includes('B')));
  const generated = engine.generate(state);
  assert.equal(generated.error, null);
  assert.deepEqual(engine.validate(state, generated.assignment), []);
});

test('balances students with known genders across tables', () => {
  const state = fixture();
  state.students.forEach((student, index) => {
    student.gender = index < 2 ? 'boy' : 'girl';
  });
  const originalRandom = Math.random;
  let seed = 12345;
  try {
    Math.random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const result = engine.generate(state);
    assert.equal(result.error, null);
    const tableGenders = new Map();
    Object.entries(result.assignment).forEach(([seatId, studentId]) => {
      const seat = state.rooms[0].items.find(item => item.id === seatId);
      if (!tableGenders.has(seat.table)) tableGenders.set(seat.table, []);
      tableGenders.get(seat.table).push(state.students.find(student => student.id === studentId).gender);
    });
    for (const genders of tableGenders.values()) {
      assert.equal(genders.filter(gender => gender === 'boy').length, 1);
      assert.equal(genders.filter(gender => gender === 'girl').length, 1);
    }
  } finally {
    Math.random = originalRandom;
  }
});

test('history discourages repeated seats', () => {
  const state = fixture();
  state.history.push({ assignment: { s0: 'A', s1: 'B', s2: 'C', s3: 'D' },
    rooms: state.rooms, students: state.students });
  const result = engine.generate(state);
  assert.equal(result.error, null);
  assert.deepEqual(engine.validate(state, result.assignment), []);
  for (const [seat, student] of Object.entries(result.assignment)) {
    assert.notEqual(state.history[0].assignment[seat], student);
  }
});

test('legacy historyPairs discourages repeated table partners', () => {
  const state = fixture();
  state.legacyHistoryPairs = { 'A|B': 5 };
  const originalRandom = Math.random;
  let seed = 12345;
  try {
    Math.random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const result = engine.generate(state);
    assert.equal(result.error, null);
    const a = Object.keys(result.assignment).find(seat => result.assignment[seat] === 'A');
    const b = Object.keys(result.assignment).find(seat => result.assignment[seat] === 'B');
    const table = id => state.rooms[0].items.find(seat => seat.id === id).table;
    assert.notEqual(table(a), table(b));
  } finally {
    Math.random = originalRandom;
  }
});

test('generates a valid 84-student assignment', () => {
  const state = { rooms: [], students: [], rules: [], history: [] };
  for (let r = 0; r < 3; r++) {
    const room = { id: 'r' + r, items: [] };
    for (let i = 0; i < 28; i++) {
      const id = r * 28 + i;
      room.items.push({ id: 's' + id, type: 'seat', x: i % 7, y: Math.floor(i / 7),
        zone: '', table: 't' + Math.floor(i / 4) });
      state.students.push({ id: 'p' + id, name: 'P' + id });
    }
    state.rooms.push(room);
  }
  const start = Date.now();
  const assignments = [];
  for (let i = 0; i < 3; i++) {
    const result = engine.generate(state);
    assert.equal(result.error, null);
    assert.equal(Object.keys(result.assignment).length, 84);
    assert.deepEqual(engine.validate(state, result.assignment), []);
    assignments.push(JSON.stringify(result.assignment));
  }
  assert.ok(Date.now() - start < 3000, 'three generations should finish promptly');
  assert.ok(new Set(assignments).size > 1, 'successive generations should vary');
});
