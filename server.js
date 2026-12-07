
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

  rooms.set(code, {
    password,
    players: [],
    started: false
  });

  res.json({
    success: true,
    code,
    message: "Sala criada com sucesso!"
  });
});

app.post("/api/join", (req, res) => {
  const { name, code, password } = req.body;
  const room = rooms.get(String(code || "").toUpperCase());

  if (!room) {
    return res.status(404).json({ error: "Sala não encontrada." });
  }

  if (room.password !== password) {
    return res.status(401).json({ error: "Senha incorreta." });
  }

  if (room.started) {
    return res.status(400).json({ error: "A partida já começou." });
  }

  if (room.players.length >= 4) {
    return res.status(400).json({ error: "A sala está cheia." });
  }

  if (!name || !name.trim()) {
    return res.status(400).json({ error: "Digite seu nome." });
  }

  const player = {
    id: makeToken(),
    name: name.trim().slice(0, 18)
  };

  room.players.push(player);

  res.json({
    success: true,
    token: player.id,
    code: String(code).toUpperCase(),
    players: room.players.map(p => p.name)
  });
});

wss.on("connection", (socket, request) => {
  const url = new URL(request.url, "http://localhost");
  const code = (url.searchParams.get("code") || "").toUpperCase();
  const token = url.searchParams.get("token");
  const room = rooms.get(code);

  if (!room || !room.players.some(p => p.id === token)) {
    socket.close(1008, "Acesso não autorizado");
    return;
  }

  socket.roomCode = code;
  socket.playerToken = token;

  socket.send(JSON.stringify({
    type: "connected",
    players: room.players.map(p => p.name)
  }));

  socket.on("message", message => {
    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }

    if (data.type === "chat") {
      const player = room.players.find(p => p.id === token);
      if (!player) return;

      wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN &&
            client.roomCode === code) {
          client.send(JSON.stringify({
            type: "chat",
            player: player.name,
            message: String(data.message || "").slice(0, 300)
          }));
        }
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
