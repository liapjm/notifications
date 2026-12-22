require("dotenv").config();
const fs = require("fs");
const crypto = require("crypto");

const RAW = "https://raw.githubusercontent.com";
const CHARTS_PAGE = "https://jimination.com/charts/charts";
const HASH_FILE = "./hashes.json";

// Naikkan angka ini kalau SOURCES / cara membandingkan diubah. Run berikutnya
// hanya menyimpan data awal, jadi subscriber tidak kebanjiran notifikasi.
const HASH_VERSION = 2;

// Ringkas satu entry jadi "judul|negara|peringkat", diurutkan supaya stabil
const ranks = (entries) =>
  (entries || [])
    .map((e) => `${e.title || e.track || e.album || e.artist}|${e.country || e.region}|${e.rank}`)
    .sort();

// Untuk chart harian: tanggal ikut dibandingkan, kecuali chart-nya kosong
const daily = (date, list) => (list.length ? [date, ...list] : []);

// name : teks di notifikasi
// tab  : tab yang dibuka saat notifikasi diklik (?tab=... di halaman charts)
// pick : bagian data yang dibandingkan. Jam update sengaja tidak ikut, supaya
//        notifikasi hanya terkirim kalau isi chart-nya memang berubah.
//        Hasil kosong ([]) = Jimin tidak ada di chart, tidak dikirim.
const SOURCES = [
  {
    name: "🟢 Spotify Chart",
    tab: "spotify-chart",
    url: `${RAW}/sstsss-sys/spotify-chart-hit/refs/heads/main/final.json`,
    pick: (d) =>
      ["global", "song", "artist", "album"].flatMap((type) =>
        ["daily", "weekly"].flatMap((period) =>
          daily(`${type} ${d[type]?.[`${period}LastUpdate`]}`, ranks(d[type]?.[period]))
        )
      ),
  },
  {
    name: "🔢 Spotify Counter",
    tab: "spotify-counter",
    url: `${RAW}/jmbn-bit/count/refs/heads/main/counter.json`,
    pick: (d) => [d.summary.totalStreams],
  },
  {
    name: "📜 Spotify History",
    tab: "jimin-stream-log",
    url: `${RAW}/sstsss-sys/chart-history/refs/heads/main/data/chart.json`,
    pick: (d) => [d.date, d.totalStreams],
  },
  {
    name: "🍎 Apple Music Daily",
    tab: "apple-music",
    url: `${RAW}/jmbn-bit/apple/refs/heads/main/apple-music.json`,
    pick: (d) => daily(d.updatedDate, ranks(d.entries)),
  },
  {
    name: "⚡ Apple Music Songs (All Genres)",
    tab: "apple-music-realtime-section",
    url: `${RAW}/sstsss-sys/realtimeapp/main/apple-music-realtime.json`,
    pick: (d) => ranks(d.entries),
  },
  {
    name: "💿 Apple Music Albums (All Genres)",
    tab: "apple-music-realtime-section",
    url: `${RAW}/sstsss-sys/albmmkaa/main/apple-music-albums-realtime.json`,
    pick: (d) => ranks(d.entries),
  },
  {
    name: "🎶 iTunes Songs",
    tab: "itunes",
    url: `${RAW}/liapjm/ituness/refs/heads/main/data/latest.json`,
    pick: (d) => ranks(d.currentChart),
  },
  {
    name: "📀 iTunes Albums",
    tab: "itunes",
    url: `${RAW}/liapjm/itunesa/refs/heads/main/data/latest.json`,
    pick: (d) => ranks(d.currentChart),
  },
  {
    name: "▶️ YouTube",
    tab: "youtube",
    url: `${RAW}/jmbn-bit/ytm/refs/heads/main/data/youtube-chart.json`,
    pick: (d) => ranks(d.entries),
  },
  {
    name: "🎵 Deezer",
    tab: "deezer-chart",
    url: `${RAW}/wonpyu/zzzzrrr/main/deezer-song.json`,
    pick: (d) => ranks(d.songs),
  },
  {
    name: "🎧 Shazam",
    tab: "shazam",
    url: `${RAW}/liapjm/shazam/refs/heads/main/data/jimin-deezer-shazam.json`,
    pick: (d) => ranks(d.shazam),
  },
  {
    name: "🏆 Digital Artist",
    tab: "digital-artist",
    url: `${RAW}/wonpyu/attnnnm/main/digital-artists.json`,
    // Berisi 300 artis, jadi hanya peringkat Jimin yang dipantau
    pick: (d) => d.artists.filter((a) => /^jimin$/i.test(a.artist.trim())).map((a) => a.rank),
  },
  // Sengaja tidak dipantau:
  // - iTunes Checker: isinya chart semua artis, jadi hampir selalu berubah
  // - All Charts: gabungan chart di atas, notifikasinya akan dobel
];

function createHash(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function loadHashes() {
  try {
    const saved = JSON.parse(fs.readFileSync(HASH_FILE, "utf8"));
    return saved._version === HASH_VERSION ? saved : {};
  } catch {
    return {};
  }
}

async function sendNotification(source) {
  const response = await fetch("https://api.onesignal.com/notifications", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Key ${process.env.ONESIGNAL_API_KEY}`,
    },
    body: JSON.stringify({
      app_id: process.env.ONESIGNAL_APP_ID,
      included_segments: ["Total Subscriptions"],
      headings: { en: "📈 Chart Updated" },
      contents: { en: `${source.name} Updated` },
      url: `${CHARTS_PAGE}?tab=${source.tab}`,
    }),
  });

  const body = await response.text();
  console.log(`OneSignal Response for ${source.name}:`, body);
  if (!response.ok) throw new Error(`OneSignal HTTP ${response.status}`);
}

async function main() {
  const oldHashes = loadHashes();
  const newHashes = { _version: HASH_VERSION };
  let failed = 0;

  for (const source of SOURCES) {
    const oldHash = oldHashes[source.name];

    try {
      const response = await fetch(`${source.url}?_=${Date.now()}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const content = source.pick(await response.json());
      const hash = createHash(content);

      if (!oldHash) {
        console.log(`${source.name}: run pertama, simpan data awal`);
      } else if (oldHash === hash) {
        console.log(`${source.name}: tidak berubah`);
      } else if (content.length === 0) {
        console.log(`${source.name}: chart kosong, tidak dikirim`);
      } else {
        console.log(`${source.name}: berubah, kirim notifikasi`);
        await sendNotification(source);
      }

      newHashes[source.name] = hash;
    } catch (error) {
      failed++;
      console.error(`❌ ${source.name}: ${error.message}`);
      // Pertahankan hash lama supaya dicoba lagi di run berikutnya
      if (oldHash) newHashes[source.name] = oldHash;
    }
  }

  fs.writeFileSync(HASH_FILE, JSON.stringify(newHashes, null, 2) + "\n");
  console.log(`Selesai: ${SOURCES.length - failed} sumber dicek, ${failed} gagal`);
}

main();
