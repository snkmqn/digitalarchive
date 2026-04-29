require('dotenv').config();
const { Pool } = require('pg');
const fs = require('fs');
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public')));
const uploadsDir = path.join(__dirname, 'public', 'uploads', 'photos');

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const sessions = new Map();
/*
session = {
  id,
  user: { name, surname, birthYear, cityCountry, goal, message },
  started: false,
  finished: false,
  photo: null,
}
*/

function createSession() {
  const id = crypto.randomBytes(4).toString('hex').toUpperCase();
  const session = {
    id,
    user: null,
    started: false,
    finished: false,
    photo: null,
  };
  sessions.set(id, session);
  return session;
}

function getOrCreateSession(id) {
  if (!id || !sessions.has(id)) {
    return createSession();
  }
  return sessions.get(id);
}

async function geocodeCity(cityCountry) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(cityCountry)}`;

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'DigitalArchiveMemory/1.0'
    }
  });

  const data = await res.json();

  if (!data.length) {
    return { latitude: null, longitude: null };
  }

  return {
    latitude: Number(data[0].lat),
    longitude: Number(data[0].lon)
  };
}

app.get('/api/session/new', async (req, res) => {
  try {
    const session = createSession();
    const host = `${req.protocol}://${req.get('host')}`;
    const mobileUrl = `${host}/mobile.html?session=${session.id}`;
    const qrDataUrl = await QRCode.toDataURL(mobileUrl);

    res.json({
      sessionId: session.id,
      mobileUrl,
      qrDataUrl
    });
  } catch (error) {
    res.status(500).json({ error: 'Не удалось создать сессию.' });
  }
});

app.get('/api/session/:id', (req, res) => {
  const id = String(req.params.id || '').toUpperCase();
  const session = sessions.get(id);

  if (!session) {
    return res.status(404).json({ error: 'Сессия не найдена.' });
  }

  res.json({
    id: session.id,
    user: session.user,
    started: session.started,
    finished: session.finished,
    hasPhoto: !!session.photo,
  });
});

app.post('/api/session/:id/photo', async (req, res) => {
  const id = String(req.params.id || '').toUpperCase();
  const session = sessions.get(id);
  const sharp = require('sharp');

  if (!session) {
    return res.status(404).json({ error: 'Сессия не найдена.' });
  }

  const { photo } = req.body || {};

  if (!photo || typeof photo !== 'string') {
    return res.status(400).json({ error: 'Фото не передано.' });
  }

  const matches = photo.match(/^data:image\/jpeg;base64,(.+)$/);

  if (!matches) {
    return res.status(400).json({ error: 'Неверный формат фото.' });
  }

  const buffer = Buffer.from(matches[1], 'base64');
  const filename = `${id}-${Date.now()}.jpg`;
  const filePath = path.join(uploadsDir, filename);
  const publicPath = `/uploads/photos/${filename}`;
  const thumbPath = path.join(uploadsDir, `thumb-${filename}`);
  const publicThumbPath = `/uploads/photos/thumb-${filename}`;


  try {
    session.photo = publicPath;
    session.finished = true;

    await sharp(buffer)
        .resize(800)
        .jpeg({ quality: 70 })
        .toFile(filePath);

    await sharp(buffer)
        .resize(150)
        .jpeg({ quality: 60 })
        .toFile(thumbPath);

    await pool.query(`
    UPDATE archive_participants
    SET photo_path = $1,
        photo_thumb_path = $2
    WHERE session_id = $3
  `, [publicPath, publicThumbPath, id]);

    io.to(`pc:${id}`).emit('photoSaved', {
      sessionId: id
    });

    res.json({ ok: true, photoPath: publicPath });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось сохранить фото.' });
  }
});

io.on('connection', (socket) => {
  socket.on('registerPC', ({ sessionId }) => {
    const id = String(sessionId || '').toUpperCase();
    const session = getOrCreateSession(id);
    socket.join(`pc:${session.id}`);
  });

  socket.on('registerMobile', ({ sessionId }) => {
    const id = String(sessionId || '').toUpperCase();
    const session = sessions.get(id);
    if (!session) {
      socket.emit('startError', { message: 'Сессия не найдена.' });
      return;
    }
    socket.join(`mobile:${session.id}`);
  });

  socket.on('startTest', async (payload) => {
    const sessionId = String(payload?.sessionId || '').toUpperCase();
    const session = sessions.get(sessionId);

    if (!session) {
      socket.emit('startError', { message: 'Сессия не найдена.' });
      return;
    }

    const name = String(payload?.name || '').trim();
    const surname = String(payload?.surname || '').trim();
    const birthYear = String(payload?.birthYear || '').trim();
    const cityCountry = String(payload?.cityCountry || '').trim();
    const goal = String(payload?.goal || '').trim();
    const message = String(payload?.message || '').trim();

    const cityRegex = /^[a-zA-Zа-яА-ЯёЁәғқңөұүһіӘҒҚҢӨҰҮҺІ\s/-]+$/;
    const yearNumber = Number(birthYear);
    const currentYear = new Date().getFullYear();
    const coords = await geocodeCity(cityCountry);

    if (!name || !surname || !birthYear || !cityCountry) {
      socket.emit('startError', { message: 'Обязательные поля: имя, фамилия, год рождения, город / страна.' });
      return;
    }

    if (!Number.isInteger(yearNumber) || yearNumber < 1900 || yearNumber > currentYear) {
      socket.emit('startError', { message: 'Год рождения должен быть числом от 1900 до текущего года.' });
      return;
    }

    if (!cityRegex.test(cityCountry)) {
      socket.emit('startError', { message: 'Город / страна должны содержать только текст.' });
      return;
    }

    session.user = {
      name,
      surname,
      birthYear: yearNumber,
      cityCountry,
      goal,
      message,
    };
    session.started = true;

    try {
      await pool.query(`
    INSERT INTO archive_participants (
       session_id,
    name,
    surname,
    birth_year,
    city_country,
    goal,
    message,
    latitude,
    longitude
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    ON CONFLICT (session_id) DO UPDATE SET
      name = EXCLUDED.name,
    surname = EXCLUDED.surname,
    birth_year = EXCLUDED.birth_year,
    city_country = EXCLUDED.city_country,
    goal = EXCLUDED.goal,
    message = EXCLUDED.message,
    latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude
  `, [
        sessionId,
        name,
        surname,
        yearNumber,
        cityCountry,
        goal,
        message,
        coords.latitude,
        coords.longitude
      ]);
    } catch (error) {
      console.error(error);
      socket.emit('startError', { message: 'Не удалось сохранить данные в базе.' });
      return;
    }

    io.to(`pc:${sessionId}`).emit('startTestOnPC', {
      sessionId,
      user: session.user
    });

    socket.emit('startAccepted', {
      ok: true,
      sessionId
    });
  });
});

app.get('/api/participants/map', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        name,
        surname,
        birth_year,
        city_country,
        goal,
        message,
        photo_path,
        photo_thumb_path,
        latitude,
        longitude,
        created_at
      FROM archive_participants
      WHERE latitude IS NOT NULL
        AND longitude IS NOT NULL
      ORDER BY created_at DESC
    `);

    const groups = new Map();

    for (const item of result.rows) {
      const key = `${item.latitude}|${item.longitude}`;

      if (!groups.has(key)) {
        groups.set(key, []);
      }

      groups.get(key).push(item);
    }

    const response = [];

    for (const items of groups.values()) {
      if (items.length > 10) {
        const first = items[0];

        response.push({
          type: 'city_cluster',
          city_country: first.city_country,
          latitude: first.latitude,
          longitude: first.longitude,
          participants_count: items.length
        });
      } else {
        response.push(...items.map(item => ({
          type: 'person',
          ...item
        })));
      }
    }

    res.json(response);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Ошибка загрузки карты.' });
  }
});

app.get('/api/participants/search', async (req, res) => {
  try {
    const name = String(req.query.name || '').trim();
    const surname = String(req.query.surname || '').trim();
    const cityCountry = String(req.query.cityCountry || '').trim();
    const birthYear = String(req.query.birthYear || '').trim();

    if (!name && !surname && !cityCountry && !birthYear) {
      return res.status(400).json({
        error: 'Введите хотя бы одно поле для поиска.'
      });
    }

    const conditions = [];
    const values = [];

    if (name) {
      values.push(`%${name}%`);
      conditions.push(`name ILIKE $${values.length}`);
    }

    if (surname) {
      values.push(`%${surname}%`);
      conditions.push(`surname ILIKE $${values.length}`);
    }

    if (cityCountry) {
      values.push(`%${cityCountry}%`);
      conditions.push(`city_country ILIKE $${values.length}`);
    }

    if (birthYear && !isNaN(Number(birthYear))) {
      values.push(Number(birthYear));
      conditions.push(`birth_year = $${values.length}`);
    }

    const result = await pool.query(`
      SELECT
        session_id,
        name,
        surname,
        birth_year,
        city_country,
        goal,
        message,
        photo_path,
        created_at
      FROM archive_participants
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC
    `, values);

    res.json(result.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Ошибка поиска.' });
  }
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Server started: http://localhost:${PORT}`);
});