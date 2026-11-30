const SPACING = 2.5;
const SEAT_OUT = 0.9;

const KNOWN = [
  { id: 'desarrollo', label: 'Desarrollo', z: -3.8, anchorX: -3.95 },
  { id: 'marketing', label: 'Diseño', z: -3.8, anchorX: 4 },
  { id: 'comercial', label: 'Ventas', z: 3.8, anchorX: -4 },
  { id: 'administracion', label: 'Dirección', z: 3.8, anchorX: 3.95 },
];

function desksFor(anchorX, z, count) {
  const desks = [];
  for (let i = 0; i < count; i += 1) {
    desks.push({ x: anchorX + (i - (count - 1) / 2) * SPACING, z });
  }
  return desks;
}

function yawFor(z, hand) {
  const desired = Math.atan2(0, z < 0 ? 1 : -1);
  const current = Math.atan2(hand.x, hand.z);
  let yaw = desired - current;
  while (yaw > Math.PI) yaw -= Math.PI * 2;
  while (yaw <= -Math.PI) yaw += Math.PI * 2;
  return yaw;
}

function routeOf(desk, index, count) {
  const side = count === 1 || index === 0 ? -1 : index === count - 1 ? 1 : -1;
  const seatZ = desk.z < 0 ? desk.z - SEAT_OUT : desk.z + SEAT_OUT;
  return [
    { x: desk.x + side * 1.2, z: seatZ },
    { x: desk.x + side * 1.2, z: desk.z < 0 ? -2.4 : 2.4 },
    { x: Math.sign(desk.x) * 1.7, z: Math.sign(desk.z) * 1.7 },
  ];
}

function islandOf(id, label, desks) {
  const xs = desks.map((d) => d.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  return {
    id,
    label,
    center: {
      x: xs.reduce((a, b) => a + b, 0) / xs.length,
      z: desks[0].z,
    },
    width: (maxX - minX) + 2.4,
    depth: 3.2,
  };
}

export function buildLayout(departments, hand) {
  const known = new Map(KNOWN.map((k) => [k.id, k]));
  const placed = [];
  const extras = [];
  for (const department of departments) {
    const agents = department.agents || [];
    if (!agents.length) continue;
    const meta = known.get(department.id);
    if (meta) placed.push({ department, meta });
    else extras.push(department);
  }

  const islands = [];
  const seats = [];
  const place = (department, meta) => {
    const desks = desksFor(meta.anchorX, meta.z, department.agents.length);
    islands.push(islandOf(department.id, meta.label, desks));
    desks.forEach((desk, index) => {
      const seatZ = desk.z < 0 ? desk.z - SEAT_OUT : desk.z + SEAT_OUT;
      seats.push({
        agentId: department.agents[index].id,
        departmentId: department.id,
        desk,
        seat: { x: desk.x, y: 0, z: seatZ },
        yaw: yawFor(desk.z, hand),
        route: routeOf(desk, index, desks.length),
      });
    });
  };
  for (const item of placed) place(item.department, item.meta);
  extras.forEach((department, index) => {
    const row = Math.floor(index / 2);
    const side = index % 2;
    place(department, {
      label: department.id,
      z: -8.8 - row * 5.5,
      anchorX: side === 0 ? -3.95 : 4,
    });
  });

  const ids = new Set(placed.map((p) => p.department.id));
  const macetas = {
    desarrollo: { x: -6.6, z: -5.6 },
    marketing: { x: 7.8, z: -5.6 },
    comercial: { x: -7.8, z: 5.6 },
    administracion: { x: 6.4, z: 5.4 },
  };
  let minZ = -7.6;
  for (const seat of seats) {
    if (seat.desk.z <= -8.8) minZ = Math.min(minZ, seat.desk.z - 1.5);
  }
  return {
    shell: { minX: -9.5, maxX: 9.5, minZ, maxZ: 9.0 },
    islands,
    seats,
    spots: [
      { x: 1.7, z: 1.7 }, { x: 1.7, z: -1.7 }, { x: -1.7, z: 1.7 }, { x: -1.7, z: -1.7 },
    ],
    camera: { x: 0, z0: 8.6, z1: 2.2 },
    props: {
      barra: { x: 0, z: 0, hx: 1.2, hz: 0.55 },
      recepcion: { x: -3.4, z: 7.0, hx: 0.9, hz: 0.35 },
      totem: { x: -4.6, z: 7.0, r: 0.4 },
      bano: { x: 7.8, z: 7.2, hx: 1.3, hz: 1.1 },
      lavabo: { x: 7.8, z: 6.35, yaw: Math.PI },
      plantas: [{ x: -2.3, z: 0 }, { x: 2.3, z: 0 }],
      macetas: [...ids].filter((id) => macetas[id]).map((id) => macetas[id]),
      mesaJuntas: ids.has('administracion') ? { x: 7.6, z: 2.0 } : null,
      monitores: ids.has('desarrollo') ? { x: -3.95, z: -6.0 } : null,
      tableroIdeas: ids.has('marketing') ? { x: 4.0, z: -6.0 } : null,
      tableroPipeline: ids.has('comercial') ? { x: -4.0, z: 5.6 } : null,
    },
  };
}