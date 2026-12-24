const clientsByUser = new Map(); // userId -> Set<{ res, role }>

export function addSseClient(userId, role, res) {
  if (!clientsByUser.has(userId)) {
    clientsByUser.set(userId, new Set());
  }
  const entry = { res, role };
  clientsByUser.get(userId).add(entry);

  return () => {
    const set = clientsByUser.get(userId);
    if (set) {
      set.delete(entry);
      if (set.size === 0) clientsByUser.delete(userId);
    }
  };
}

function writeEvent(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export function sendToUser(userId, event, data) {
  const set = clientsByUser.get(Number(userId));
  if (!set) return;
  for (const client of set) {
    writeEvent(client.res, event, data);
  }
}

export function sendToAdmins(event, data) {
  for (const set of clientsByUser.values()) {
    for (const client of set) {
      if (client.role === 'admin') {
        writeEvent(client.res, event, data);
      }
    }
  }
}

export function broadcastToStudents(event, data) {
  for (const set of clientsByUser.values()) {
    for (const client of set) {
      if (client.role === 'student') {
        writeEvent(client.res, event, data);
      }
    }
  }
}

