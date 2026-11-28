function asignarLooksFaltantes({ agentIds, profiles, totalLooks, rng = Math.random, log = () => {} }) {
  let asignados = 0;
  for (const agentId of agentIds) {
    if (profiles.lookOf(agentId) !== null) continue;
    const lookId = Math.floor(rng() * totalLooks);
    profiles.setLook(agentId, lookId);
    asignados += 1;
  }
  if (asignados > 0) log(`Se asignó un look aleatorio a ${asignados} agente(s) sin apariencia configurada.`);
  return asignados;
}

module.exports = { asignarLooksFaltantes };
