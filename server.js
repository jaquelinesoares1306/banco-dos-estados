
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.json());
app.use(express.static("."));

const rooms = new Map();
const ADMIN_KEY = process.env.ADMIN_KEY;

function makeCode() {
  let code;
  do {
    code = Math.random().toString(36).substring(2, 7).toUpperCase();
  } while (rooms.has(code));
  return code;
}

function makeToken() {
  return crypto.randomBytes(24).toString("hex");
}

function publicPlayers(room) {
  return room.players.map(p => ({
    name: p.name,
    ready: p.ready,
    host: p.host
  }));
}

function broadcastRoom(code, payload) {
  const message = JSON.stringify(payload);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN && client.roomCode === code) {
      client.send(message);
    }
  });
}

app.get("/api/status", (req, res) => {
  res.json({ online: true, game: "Banco dos Estados" });
});

app.post("/api/rooms", (req, res) => {
  const { adminKey, password } = req.body;

  if (!ADMIN_KEY || adminKey !== ADMIN_KEY) {
    return res.status(403).json({ error: "Acesso de administrador negado." });
  }

  if (!password || password.length < 3) {
    return res.status(400).json({ error: "Crie uma senha com pelo menos 3 caracteres." });
  }

  const code = makeCode();
  rooms.set(code, { password, players: [], started: false });

  res.json({ success: true, code });
});

app.post("/api/join", (req, res) => {
  const { name, code, password } = req.body;
  const roomCode = String(code || "").toUpperCase();
  const room = rooms.get(roomCode);

  if (!room) return res.status(404).json({ error: "Sala não encontrada." });
  if (room.password !== password) return res.status(401).json({ error: "Senha incorreta." });
  if (room.started) return res.status(400).json({ error: "A partida já começou." });
  if (room.players.length >= 4) return res.status(400).json({ error: "Limite de 4 jogadores atingido." });
  if (!name || !name.trim()) return res.status(400).json({ error: "Digite seu nome." });

  const cleanName = name.trim().slice(0, 18);

  if (room.players.some(p => p.name.toLowerCase() === cleanName.toLowerCase())) {
    return res.status(409).json({ error: "Esse nome já está sendo usado na sala." });
  }

  const player = {
    id: makeToken(),
    name: cleanName,
    ready: false,
    host: room.players.length === 0
  };

  room.players.push(player);
  broadcastRoom(roomCode, { type: "room_update", players: publicPlayers(room) });

  res.json({
    success: true,
    token: player.id,
    code: roomCode,
    host: player.host,
    players: publicPlayers(room)
  });
});

wss.on("connection", (socket, request) => {
  const url = new URL(request.url, "http://localhost");
  const code = (url.searchParams.get("code") || "").toUpperCase();
  const token = url.searchParams.get("token");
  const room = rooms.get(code);
  const player = room && room.players.find(p => p.id === token);

  if (!room || !player) {
    socket.close(1008, "Acesso não autorizado");
    return;
  }

  socket.roomCode = code;
  socket.playerToken = token;

  socket.send(JSON.stringify({
    type: "room_update",
    players: publicPlayers(room),
    started: room.started
  }));

  socket.on("message", raw => {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    const current = room.players.find(p => p.id === token);
    if (!current) return;

    if (data.type === "ready" && !room.started) {
      current.ready = Boolean(data.ready);
      broadcastRoom(code, { type: "room_update", players: publicPlayers(room) });
    }

    if (data.type === "start") {
      const allReady = room.players.length >= 2 &&
        room.players.every(p => p.ready);

      if (!current.host) {
        socket.send(JSON.stringify({
          type: "notice",
          message: "Somente o anfitrião pode iniciar."
        }));
        return;
      }

      if (!allReady) {
        socket.send(JSON.stringify({
          type: "notice",
          message: "São necessários pelo menos 2 jogadores e todos devem estar prontos."
        }));
        return;
      }

      room.started = true;
      broadcastRoom(code, {
        type: "game_started",
        message: "A partida vai começar!"
      });
    }

    if (data.type === "chat") {
      broadcastRoom(code, {
        type: "chat",
        player: current.name,
        message: String(data.message || "").slice(0, 300)
      });
    }
  });
});

app.get("/", (req, res) => {
  res.sendFile(__dirname + "/index.html");
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log("Banco dos Estados online na porta " + PORT);
});
