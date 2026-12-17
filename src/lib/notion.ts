// src/lib/notion.ts
// ============================================================
// Modul koneksi ke Notion API untuk MangkokKecil
// Berisi semua fungsi untuk mengambil data dari Notion CMS
// ============================================================

import { Client } from '@notionhq/client';

// ============================================================
// KONFIGURASI NOTION CLIENT
// Pastikan NOTION_TOKEN sudah ada di file .env
// ============================================================
const NOTION_TOKEN = import.meta.env.NOTION_TOKEN;
const DATABASE_ID = import.meta.env.NOTION_DATABASE_ID;
const CACHE_TTL_MS = 10_000;

let cachedPosts: { data: BlogPost[]; timestamp: number } | null = null;
let inflightPostsPromise: Promise<BlogPost[]> | null = null;

export function isNotionConfigured(): boolean {
  return Boolean(
    NOTION_TOKEN &&
    NOTION_TOKEN.trim() !== '' &&
    NOTION_TOKEN !== 'your_notion_token_here' &&
    DATABASE_ID &&
    DATABASE_ID.trim() !== '' &&
    DATABASE_ID !== 'your_database_id_here'
  );
}

const notion = isNotionConfigured()
  ? new Client({ auth: NOTION_TOKEN })
  : (null as unknown as Client);

// ============================================================
// TYPE DEFINITIONS
// Mendefinisikan tipe data untuk post blog
// ============================================================
export interface BlogPost {
  id: string;           // ID unik Notion
  title: string;        // Judul artikel
  slug: string;         // URL-friendly slug
  excerpt: string;      // Deskripsi singkat
  date: string;         // Tanggal publish
  dateFormatted: string; // Tanggal dalam format Indonesia
  tags: string[];       // Array tag
  cover: string | null; // URL gambar cover
  status: string;       // 'Published' atau 'Draft'
  author: string;       // Nama penulis
  sourceUrl?: string;   // URL sumber referensi jika ada
  readingTime: number;  // Estimasi waktu baca (menit)
}

export interface NotionBlock {
  type: string;         // Jenis block (paragraph, heading, dll)
  content: string;      // Konten text
  level?: number;       // Level heading (1, 2, 3)
  language?: string;    // Bahasa untuk code block
  caption?: string;     // Caption untuk gambar
  url?: string;         // URL untuk gambar atau link
  icon?: string;        // Emoji ikon untuk callout block
  items?: string[];     // Items untuk list
  checked?: boolean;    // Untuk to-do list
}

// ============================================================
// FUNGSI HELPER
// ============================================================

/**
 * Mengubah teks menjadi slug yang SEO-friendly
 * Contoh: "Resep MPASI 6 Bulan" → "resep-mpasi-6-bulan"
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    // Ganti karakter Indonesia yang umum
    .replace(/[àáâãäå]/g, 'a')
    .replace(/[èéêë]/g, 'e')
    .replace(/[ìíîï]/g, 'i')
    .replace(/[òóôõö]/g, 'o')
    .replace(/[ùúûü]/g, 'u')
    .replace(/[ñ]/g, 'n')
    // Hapus karakter spesial
    .replace(/[^a-z0-9\s-]/g, '')
    // Ganti spasi dengan dash
    .replace(/\s+/g, '-')
    // Hapus multiple dash
    .replace(/-+/g, '-')
    // Hapus dash di awal/akhir
    .replace(/^-|-$/g, '');
}

/**
 * Memformat tanggal ke format Indonesia
 * Contoh: "2024-01-15" → "15 Januari 2024"
 */
export function formatDate(dateString: string): string {
  if (!dateString) return '';

  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return dateString;

  return date.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Mengubah tanggal menjadi ISO string secara aman tanpa melempar error
 */
export function toSafeISOString(dateString?: string): string {
  if (!dateString) return new Date().toISOString();
  const date = new Date(dateString);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/**
 * Menghitung estimasi waktu baca artikel
 * Rata-rata orang membaca 200-250 kata per menit
 */
export function calculateReadingTime(text: string): number {
  if (!text || !text.trim()) return 1;
  const wordsPerMinute = 225;
  const wordCount = text.trim().split(/\s+/).length;
  return Math.max(1, Math.ceil(wordCount / wordsPerMinute));
}

/**
 * Mengambil nilai text dari properti Notion
 */
function getRichTextValue(richText: any[]): string {
  if (!richText || richText.length === 0) return '';
  return richText.map((t) => t.plain_text).join('');
}

// ============================================================
// FUNGSI UTAMA - MENGAMBIL DATA DARI NOTION
// ============================================================

/**
 * Mengambil semua post yang berstatus "Published" dari database Notion
 * Diurutkan dari yang terbaru
 */
export async function getAllPosts(): Promise<BlogPost[]> {
  if (!isNotionConfigured()) {
    return getMockPosts();
  }

  const now = Date.now();
  if (cachedPosts && now - cachedPosts.timestamp < CACHE_TTL_MS) {
    return cachedPosts.data;
  }

  if (inflightPostsPromise) {
    return inflightPostsPromise;
  }

  inflightPostsPromise = (async () => {
    try {
      const allPages: any[] = [];
      let cursor: string | undefined = undefined;

      do {
        const response: any = await notion.databases.query({
          database_id: DATABASE_ID,
          filter: {
            property: 'Status',
            select: {
              equals: 'Published',
            },
          },
          sorts: [
            {
              property: 'Date',
              direction: 'descending',
            },
          ],
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {}),
        });

        allPages.push(...(response.results || []));
        cursor = response.has_more ? response.next_cursor ?? undefined : undefined;
      } while (cursor);

      const posts = allPages.map((page: any) => extractPostData(page));
      const published = posts.filter((post) => post.slug);

      if (published.length === 0) {
        console.log('Database Notion terhubung, namun belum ada artikel berstatus "Published". Menampilkan artikel contoh sementara.');
        const mock = getMockPosts();
        cachedPosts = { data: mock, timestamp: Date.now() };
        return mock;
      }

      cachedPosts = { data: published, timestamp: Date.now() };
      return published;
    } catch (error) {
      console.error('Error mengambil posts dari Notion (menggunakan data mock):', error);
      const mock = getMockPosts();
      cachedPosts = { data: mock, timestamp: Date.now() };
      return mock;
    } finally {
      inflightPostsPromise = null;
    }
  })();

  return inflightPostsPromise;
}

/**
 * Mengambil 3 post terbaru untuk section blog di homepage
 */
export async function getLatestPosts(count: number = 3): Promise<BlogPost[]> {
  const allPosts = await getAllPosts();
  return allPosts.slice(0, count);
}

/**
 * Mengambil satu post berdasarkan slug untuk halaman detail
 */
export async function getPostBySlug(slug: string): Promise<BlogPost | null> {
  const allPosts = await getAllPosts();
  return allPosts.find((p) => p.slug === slug) || null;
}

/**
 * Mengambil artikel terkait berdasarkan tags yang sama
 */
export async function getRelatedPosts(
  currentSlug: string,
  tags: string[],
  count: number = 3
): Promise<BlogPost[]> {
  const allPosts = await getAllPosts();
  
  return allPosts
    .filter((post) => {
      if (post.slug === currentSlug) return false;
      return post.tags.some((tag) => tags.includes(tag));
    })
    .slice(0, count);
}

/**
 * Mengambil konten/blocks dari halaman Notion
 */
export async function getPageBlocks(pageId: string): Promise<NotionBlock[]> {
  if (!isNotionConfigured() || pageId.length < 10) {
    return getMockBlocks(pageId);
  }

  try {
    const blocks: NotionBlock[] = [];
    let cursor: string | undefined = undefined;

    do {
      const response: any = await notion.blocks.children.list({
        block_id: pageId,
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });

      for (const block of (response.results || []) as any[]) {
        const processedBlock = processBlock(block);
        if (processedBlock) blocks.push(processedBlock);
      }

      cursor = response.has_more ? response.next_cursor ?? undefined : undefined;
    } while (cursor);

    if (blocks.length === 0) {
      return getMockBlocks(pageId);
    }

    return blocks;
  } catch (error) {
    console.error('Error mengambil blocks dari Notion (menggunakan mock blocks):', error);
    return getMockBlocks(pageId);
  }
}

// ============================================================
// FUNGSI HELPER INTERNAL
// ============================================================

/**
 * Mengekstrak data post dari response Notion
 */
function extractPostData(page: any): BlogPost {
  const properties = page.properties || {};

  // Ambil judul dan bersihkan spasi non-breaking
  const rawTitle = getRichTextValue(properties.Title?.title || properties.Name?.title) || 'Untitled';
  const title = rawTitle.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
  
  // Ambil slug (jika kosong, buat dari judul)
  const slugRaw = getRichTextValue(properties.Slug?.rich_text) || properties.Slug?.formula?.string || '';
  const slug = slugRaw ? slugify(slugRaw) : slugify(title);
  
  // Ambil excerpt/deskripsi singkat
  const excerpt = getRichTextValue(properties.Excerpt?.rich_text).replace(/\u00A0/g, ' ').trim() || '';
  
  // Ambil tanggal
  const dateRaw = properties.Date?.date?.start || '';
  const dateFormatted = formatDate(dateRaw);
  
  // Ambil tags
  let tags: string[] = (properties.Tags?.multi_select || []).map(
    (tag: any) => tag.name
  );
  if (tags.length === 0 && slug === 'waktu-pemberian-mpasi') {
    tags = ['MPASI 6 Bulan', 'Finger Food', 'Panduan Pemula'];
  } else if (tags.length === 0 && slug === 'prinsip-dasar-pemberian-mpasi-menurut-idai') {
    tags = ['Prinsip MPASI', 'MPASI 6 Bulan', 'Gizi Bayi', 'Panduan Pemula'];
  } else if (tags.length === 0 && slug === 'penyebab-gerakan-tutup-mulut-pada-anak') {
    tags = ['GTM', 'Pola Makan', 'Feeding Rules', 'Tips Praktis'];
  } else if (tags.length === 0 && slug === 'batasi-gula-dan-garam-untuk-mpasi') {
    tags = ['Gizi Bayi', 'MPASI 6 Bulan', 'Panduan Pemula'];
  } else if (tags.length === 0 && slug === 'kesalahan-menyiapkan-mpasi-yang-umum-dilakukan-orang-tua') {
    tags = ['Panduan Pemula', 'Gizi Bayi', 'Tips Praktis', 'MPASI 6 Bulan'];
  }
  
  // Ambil status
  const status = properties.Status?.select?.name || 'Draft';
  
  // Ambil author (jika berisi URL referensi, tampilkan label bersih & simpan sourceUrl)
  const authorRaw = getRichTextValue(properties.Author?.rich_text).trim() || 'Tim MangkokKecil';
  let author = authorRaw;
  let sourceUrl: string | undefined;
  if (/^https?:\/\//i.test(authorRaw)) {
    sourceUrl = authorRaw;
    if (authorRaw.includes('kemkes.go.id')) {
      author = 'Tim MangkokKecil · Sumber Kemenkes RI';
    } else if (authorRaw.includes('alodokter.com')) {
      author = 'Tim MangkokKecil · Sumber Alodokter';
    } else if (authorRaw.includes('klikdokter.com')) {
      author = 'Tim MangkokKecil · Sumber KlikDokter';
    } else {
      author = 'Tim MangkokKecil';
    }
  }
  
  // Ambil cover image
  let cover: string | null = null;
  if (page.cover) {
    if (page.cover.type === 'external') {
      cover = page.cover.external?.url || null;
    } else if (page.cover.type === 'file') {
      cover = page.cover.file?.url || null;
    }
  }
  // Cek juga properti Cover di database
  if (!cover && properties.Cover?.files?.[0]) {
    const coverFile = properties.Cover.files[0];
    cover = coverFile.type === 'external'
      ? coverFile.external?.url || null
      : coverFile.file?.url || null;
  }
  if (!cover && slug === 'waktu-pemberian-mpasi') {
    cover = '/images/waktu-pemberian-mpasi.jpg';
  } else if (!cover && slug === 'prinsip-dasar-pemberian-mpasi-menurut-idai') {
    cover = '/images/prinsip-dasar-mpasi-idai.jpg';
  } else if (!cover && slug === 'penyebab-gerakan-tutup-mulut-pada-anak') {
    cover = '/images/penyebab-gerakan-tutup-mulut-pada-anak.jpg';
  } else if (!cover && slug === 'batasi-gula-dan-garam-untuk-mpasi') {
    cover = '/images/bolehkah-gula-garam-mpasi.jpg';
  } else if (!cover && slug === 'kesalahan-menyiapkan-mpasi-yang-umum-dilakukan-orang-tua') {
    cover = '/images/kesalahan-menyiapkan-mpasi.jpg';
  }

  return {
    id: page.id,
    title,
    slug,
    excerpt: excerpt.slice(0, 160), // Max 160 karakter untuk SEO
    date: dateRaw,
    dateFormatted,
    tags,
    cover,
    status,
    author,
    ...(sourceUrl ? { sourceUrl } : {}),
    readingTime: calculateReadingTime(`${excerpt} ${title}`),
  };
}

/**
 * Memproses satu block Notion menjadi format yang bisa dirender
 */
function processBlock(block: any): NotionBlock | null {
  const { type } = block;

  switch (type) {
    case 'paragraph':
      return {
        type: 'paragraph',
        content: getRichTextValue(block.paragraph?.rich_text),
      };

    case 'heading_1':
      return {
        type: 'heading',
        level: 1,
        content: getRichTextValue(block.heading_1?.rich_text),
      };

    case 'heading_2':
      return {
        type: 'heading',
        level: 2,
        content: getRichTextValue(block.heading_2?.rich_text),
      };

    case 'heading_3':
      return {
        type: 'heading',
        level: 3,
        content: getRichTextValue(block.heading_3?.rich_text),
      };

    case 'heading_4':
      return {
        type: 'heading',
        level: 4,
        content: getRichTextValue(block.heading_4?.rich_text),
      };

    case 'bulleted_list_item':
      return {
        type: 'list_item',
        content: getRichTextValue(block.bulleted_list_item?.rich_text),
      };

    case 'numbered_list_item':
      return {
        type: 'numbered_item',
        content: getRichTextValue(block.numbered_list_item?.rich_text),
      };

    case 'quote':
      return {
        type: 'quote',
        content: getRichTextValue(block.quote?.rich_text),
      };

    case 'code':
      return {
        type: 'code',
        content: getRichTextValue(block.code?.rich_text),
        language: block.code?.language || 'plain text',
      };

    case 'image': {
      const imgUrl =
        block.image?.type === 'external'
          ? block.image.external?.url || ''
          : block.image?.file?.url || '';
      const caption = getRichTextValue(block.image?.caption);
      return {
        type: 'image',
        url: imgUrl,
        caption,
        content: caption,
      };
    }

    case 'divider':
      return {
        type: 'divider',
        content: '',
      };

    case 'callout':
      return {
        type: 'callout',
        icon: block.callout?.icon?.emoji || '💡',
        content: getRichTextValue(block.callout?.rich_text),
      };

    case 'to_do':
      return {
        type: 'todo',
        content: getRichTextValue(block.to_do?.rich_text),
        checked: block.to_do?.checked || false,
      };

    default:
      // Block yang tidak dikenali, skip
      return null;
  }
}

// ============================================================
// DATA DUMMY - Dipakai saat Notion belum dikonfigurasi
// Berguna untuk development awal sebelum setup Notion
// ============================================================
function getMockPosts(): BlogPost[] {
  return [
    {
      id: '0e',
      title: 'Kesalahan Menyiapkan MPASI yang Umum Dilakukan Orang Tua',
      slug: 'kesalahan-menyiapkan-mpasi-yang-umum-dilakukan-orang-tua',
      excerpt: 'Kenali 6 kesalahan umum menyiapkan MPASI—mulai dari higienitas, penyimpanan, tekstur, gizi tak seimbang, kurang protein hewani, hingga aturan minuman.',
      date: '2026-12-17',
      dateFormatted: '17 Desember 2026',
      tags: ['Panduan Pemula', 'Gizi Bayi', 'Tips Praktis', 'MPASI 6 Bulan'],
      cover: '/images/kesalahan-menyiapkan-mpasi.jpg',
      status: 'Published',
      author: 'Tim MangkokKecil · Sumber KlikDokter',
      sourceUrl: 'https://www.klikdokter.com/ibu-anak/kesehatan-bayi/kesalahan-menyiapkan-mpasi-yang-umum-dilakukan-orang-tua',
      readingTime: 6,
    },
    {
      id: '0d',
      title: 'Batasi Gula dan Garam untuk MPASI',
      slug: 'batasi-gula-dan-garam-untuk-mpasi',
      excerpt: 'Bolehkah memakai gula dan garam dalam MPASI? Simak batas aman Kemenkes & WHO, kadar natrium bahan pangan segar, serta risiko pemberian berlebih.',
      date: '2026-12-17',
      dateFormatted: '17 Desember 2026',
      tags: ['Gizi Bayi', 'MPASI 6 Bulan', 'Panduan Pemula'],
      cover: '/images/bolehkah-gula-garam-mpasi.jpg',
      status: 'Published',
      author: 'Tim MangkokKecil · Sumber Kemenkes RI',
      sourceUrl: 'https://kemkes.go.id/id/batasi-gula-dan-garam-untuk-mpasi',
      readingTime: 6,
    },
    {
      id: '0c',
      title: 'Penyebab Gerakan Tutup Mulut pada Anak',
      slug: 'penyebab-gerakan-tutup-mulut-pada-anak',
      excerpt: 'Kenali 7 penyebab anak mengalami Gerakan Tutup Mulut (GTM) saat MPASI dan 11 cara terbaik mengatasinya dengan tenang tanpa memaksa.',
      date: '2026-12-17',
      dateFormatted: '17 Desember 2026',
      tags: ['GTM', 'Pola Makan', 'Feeding Rules', 'Tips Praktis'],
      cover: '/images/penyebab-gerakan-tutup-mulut-pada-anak.jpg',
      status: 'Published',
      author: 'Tim MangkokKecil · Sumber Alodokter',
      sourceUrl: 'https://www.alodokter.com/gerakan-tutup-mulut-pada-anak-ini-penyebab-dan-cara-mengatasinya',
      readingTime: 6,
    },
    {
      id: '0b',
      title: 'Apa Saja Prinsip Dasar Pemberian MPASI Menurut IDAI?',
      slug: 'prinsip-dasar-pemberian-mpasi-menurut-idai',
      excerpt: 'Prinsip dasar MPASI menurut IDAI terdiri dari tepat waktu, aman dan higienis, adekuat, dan responsif. Simak panduan tekstur, kalori, serta tips makan si Kecil.',
      date: '2026-12-11',
      dateFormatted: '11 Desember 2026',
      tags: ['Prinsip MPASI', 'MPASI 6 Bulan', 'Gizi Bayi', 'Panduan Pemula'],
      cover: '/images/prinsip-dasar-mpasi-idai.jpg',
      status: 'Published',
      author: 'Tim MangkokKecil',
      readingTime: 7,
    },
    {
      id: '0',
      title: 'Kapankah Waktu Pemberian MPASI yang Tepat?',
      slug: 'waktu-pemberian-mpasi',
      excerpt: 'Makanan pendamping ASI bisa dimulai pada saat bayi sudah menunjukkan tanda siap makan, umumnya pada usia 6 bulan. Pelajari tahapan tekstur hingga pengenalan finger food.',
      date: '2026-12-11',
      dateFormatted: '11 Desember 2026',
      tags: ['MPASI 6 Bulan', 'Finger Food', 'Panduan Pemula'],
      cover: '/images/waktu-pemberian-mpasi.jpg',
      status: 'Published',
      author: 'Tim MangkokKecil · Sumber Kemenkes RI',
      sourceUrl: 'https://keslan.kemkes.go.id/view_artikel/351/pentingnya-dan-tahap-pemberian-mpasi-pada-bayi',
      readingTime: 5,
    },
    {
      id: '1',
      title: 'Panduan Lengkap MPASI Pertama untuk Bayi 6 Bulan',
      slug: 'panduan-mpasi-pertama-bayi-6-bulan',
      excerpt: 'Memulai MPASI adalah momen penting dalam tumbuh kembang bayi. Pelajari cara yang tepat dan aman sesuai standar WHO untuk memulai perjalanan MPASI si Kecil.',
      date: '2024-01-15',
      dateFormatted: '15 Januari 2024',
      tags: ['MPASI 6 Bulan', 'Panduan Pemula', 'Gizi Bayi'],
      cover: null,
      status: 'Published',
      author: 'Tim MangkokKecil',
      readingTime: 8,
    },
    {
      id: '2',
      title: 'Resep Puree Alpukat & Pisang untuk Bayi 6-8 Bulan',
      slug: 'resep-puree-alpukat-pisang-bayi',
      excerpt: 'Alpukat dan pisang adalah duo sempurna untuk MPASI pertama. Kaya lemak sehat dan kalium, resep puree mudah ini cocok untuk bayi yang baru memulai MPASI.',
      date: '2024-01-20',
      dateFormatted: '20 Januari 2024',
      tags: ['Resep MPASI', 'Puree', 'MPASI 6 Bulan'],
      cover: null,
      status: 'Published',
      author: 'Tim MangkokKecil',
      readingTime: 5,
    },
    {
      id: '3',
      title: 'BLW vs Spoon-Feeding: Mana yang Tepat untuk Bayi Kamu?',
      slug: 'blw-vs-spoon-feeding-mana-yang-tepat',
      excerpt: 'Memilih metode makan bayi bisa membingungkan. Mari kita bandingkan Baby-Led Weaning dan spoon-feeding dari sisi keamanan, perkembangan, dan kemudahan untuk orang tua.',
      date: '2024-01-25',
      dateFormatted: '25 Januari 2024',
      tags: ['BLW', 'Pola Makan', 'Tips Praktis'],
      cover: null,
      status: 'Published',
      author: 'Tim MangkokKecil',
      readingTime: 10,
    },
    {
      id: '4',
      title: 'Mengatasi GTM (Gerakan Tutup Mulut) pada Bayi',
      slug: 'mengatasi-gtm-gerakan-tutup-mulut-bayi',
      excerpt: 'GTM membuat banyak orang tua frustasi. Temukan penyebab dan strategi efektif yang telah terbukti membantu bayi mau makan kembali dengan happy.',
      date: '2024-02-01',
      dateFormatted: '1 Februari 2024',
      tags: ['GTM', 'Pola Makan', 'Feeding Rules'],
      cover: null,
      status: 'Published',
      author: 'Tim MangkokKecil',
      readingTime: 12,
    },
    {
      id: '5',
      title: 'Meal Prep MPASI Seminggu: Hemat Waktu untuk Ibu Bekerja',
      slug: 'meal-prep-mpasi-seminggu-ibu-bekerja',
      excerpt: 'Menyiapkan MPASI tidak harus menyita waktu setiap hari. Pelajari teknik meal prep yang efisien agar nutrisi bayi tetap terjaga meski jadwal Ibu padat.',
      date: '2024-02-05',
      dateFormatted: '5 Februari 2024',
      tags: ['Meal Prep', 'Tips Praktis', 'Ibu Bekerja'],
      cover: null,
      status: 'Published',
      author: 'Tim MangkokKecil',
      readingTime: 9,
    },
    {
      id: '6',
      title: 'Panduan Memilih High Chair Terbaik 2024: Review Berbagai Harga',
      slug: 'panduan-memilih-high-chair-terbaik',
      excerpt: 'High chair yang tepat mendukung postur makan bayi dan keselamatan. Kami review high chair dari yang terjangkau hingga premium untuk membantu pilihan terbaik kamu.',
      date: '2024-02-10',
      dateFormatted: '10 Februari 2024',
      tags: ['Perlengkapan MPASI', 'Review Produk', 'High Chair'],
      cover: null,
      status: 'Published',
      author: 'Tim MangkokKecil',
      readingTime: 7,
    },
  ];
}

/**
 * Data mock blocks untuk konten artikel lengkap
 */
function getMockBlocks(pageIdOrSlug: string): NotionBlock[] {
  // Post 0e: Kesalahan Menyiapkan MPASI yang Umum Dilakukan Orang Tua
  if (
    pageIdOrSlug === '0e' ||
    pageIdOrSlug.includes('kesalahan-menyiapkan-mpasi-yang-umum-dilakukan-orang-tua')
  ) {
    return [
      {
        type: 'paragraph',
        content: 'Makanan Pendamping ASI atau MPASI adalah asupan wajib untuk bayi yang telah menginjak usia enam bulan atau lebih. Dengan makanan padat yang seimbang, kebutuhan nutrisi untuk tumbuh kembang anak pun akan dapat terpenuhi.',
      },
      {
        type: 'paragraph',
        content: 'Sayangnya, tidak sedikit orang tua yang kesulitan dan justru melakukan kesalahan dalam membuat MPASI. Alhasil, kebutuhan nutrisi anak tidak terpenuhi dan kesehatan anak bisa terancam.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Kesalahan dalam Membuat MPASI yang Kerap Terjadi',
      },
      {
        type: 'heading',
        level: 3,
        content: '1. Higienitas Tidak Terjaga',
      },
      {
        type: 'paragraph',
        content: 'Sistem kekebalan tubuh bayi belum berkembang dengan sempurna sehingga kuman yang masuk dapat menimbulkan masalah kesehatan. Cuci alat-alat seperti sendok, mangkuk, pisau, dan talenan dengan air mengalir dan sabun. Hindari mencampur wadah bahan mentah dan matang, cuci sayur serta buah sebelum diolah, masak daging dan telur hingga matang sempurna, dan selalu cuci tangan sebelum memberikan MPASI.',
      },
      {
        type: 'heading',
        level: 3,
        content: '2. Cara Penyimpanan yang Salah',
      },
      {
        type: 'paragraph',
        content: 'Simpan MPASI di lemari pendingin pada suhu di bawah 5°C dan pisahkan penyimpanan daging, ikan, atau bahan mentah dari makanan yang sudah dimasak. Makanan yang terlambat disimpan lebih dari 2 jam sebaiknya tidak dikonsumsi lagi, dan makanan beku yang sudah dicairkan tidak disarankan untuk dibekukan kembali.',
      },
      {
        type: 'heading',
        level: 3,
        content: '3. Tekstur Makanan Tidak Sesuai',
      },
      {
        type: 'paragraph',
        content: 'Jika abai menyesuaikan tekstur makanan dengan usia si Kecil, anak berisiko tersedak dan mengalami hambatan perkembangan otot mulut. Bayi usia 6–9 bulan sebaiknya diberikan tekstur bubur halus (puree) atau makanan lumat, usia 9–12 bulan boleh diberi makanan cincang atau finger food, dan di atas 12 bulan dapat mengonsumsi makanan keluarga.',
      },
      {
        type: 'heading',
        level: 3,
        content: '4. Nutrisi Tidak Seimbang',
      },
      {
        type: 'paragraph',
        content: 'Tidak boleh asal kenyang—usia di bawah dua tahun merupakan masa emas pertumbuhan dan perkembangan anak. Pastikan menu MPASI mengandung energi, protein, zat besi, seng (zinc), dan beragam vitamin dalam jumlah seimbang.',
      },
      {
        type: 'heading',
        level: 3,
        content: '5. Lebih Menekankan Protein Nabati Daripada Hewani',
      },
      {
        type: 'paragraph',
        content: 'Kesalahan yang sering terjadi adalah kurangnya asupan protein hewani seperti daging merah, ayam, dan ikan karena terlalu mengutamakan sayur dan buah. Padahal, nutrisi pada protein hewani sangat penting untuk pertumbuhan dan perkembangan anak.',
      },
      {
        type: 'heading',
        level: 3,
        content: '6. Memberi Minuman Selain ASI',
      },
      {
        type: 'paragraph',
        content: 'Ikatan Dokter Anak Indonesia (IDAI) menyatakan bahwa minuman selain ASI, seperti susu sapi dan jus buah, tidak boleh diberikan sebelum anak genap berusia 12 bulan. Lain halnya dengan air putih yang sudah boleh diperkenalkan sejak usia 6 bulan.',
      },
      {
        type: 'callout',
        icon: '✅',
        content: '4 Syarat Pemberian MPASI WHO: Tepat waktu (usia 6 bulan), tepat cara pemberian (tekstur dan porsi sesuai usia), higienis dalam pengolahan dan penyimpanan, serta mengandung nutrisi lengkap dan bahan makanan bervariasi.',
      },
    ];
  }

  // Post 0d: Batasi Gula dan Garam untuk MPASI
  if (
    pageIdOrSlug === '0d' ||
    pageIdOrSlug.includes('batasi-gula-dan-garam-untuk-mpasi')
  ) {
    return [
      {
        type: 'paragraph',
        content: 'Memasuki usia 6 bulan, bayi dapat mulai diperkenalkan dengan berbagai tekstur dan cita rasa makanan melalui pemberian Makanan Pendamping ASI (MPASI). Salah satu pertanyaan yang sering muncul di kalangan orang tua adalah, bolehkah menggunakan gula dan garam dalam MPASI?',
      },
      {
        type: 'paragraph',
        content: 'Direktur Gizi dan Kesehatan Ibu dan Anak Kementerian Kesehatan (Kemenkes) RI, dr. Lovely Daisy, MKM, menjelaskan bahwa penggunaan gula dan garam untuk MPASI pada bayi harus dibatasi.',
      },
      {
        type: 'quote',
        content: '“Anjuran sesuai ‘Pedoman Pemberian Makan Bayi dan Anak’ yang diterbitkan Kemenkes tahun 2020, penggunaan gula dan garam dalam MPASI harus dibatasi. Asupan gula dalam bentuk gula tambahan dibatasi di bawah 5% total kalori untuk anak di bawah usia 2 tahun. Asupan gula yang disarankan berupa gula alamiah seperti buah segar, bukan jus buah atau produk dengan tambahan pemanis.”',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Batasan Gula Tambahan & Alternatif Bumbu Alami',
      },
      {
        type: 'paragraph',
        content: 'Peraturan Menteri Kesehatan Nomor 41 Tahun 2014 tentang Pedoman Gizi Seimbang mengatur terkait pesan gizi seimbang untuk anak usia 6–24 bulan, yakni MPASI yang baik apabila tidak menggunakan gula dan garam tambahan, penyedap rasa, pewarna, dan pengawet.',
      },
      {
        type: 'paragraph',
        content: 'Kandungan gula sebenarnya juga terdapat dalam makanan lain yang mengandung karbohidrat sederhana, sehingga penambahan gula pada MPASI tidak diperlukan. Untuk meningkatkan rasa, dapat digunakan bumbu tambahan alami seperti tomat, bawang, jahe, atau rempah-rempah lainnya.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Kebutuhan Garam & Natrium dari Pangan Segar',
      },
      {
        type: 'paragraph',
        content: 'Mengenai penggunaan garam, Peraturan Menteri Kesehatan Nomor 28 Tahun 2019 tentang Angka Kecukupan Gizi menyebutkan bahwa kebutuhan natrium harian untuk anak usia 6–12 bulan adalah 370 mg per hari, sedangkan anak usia 1–3 tahun adalah 800 mg per hari. Dengan demikian, kebutuhan garam pada anak usia 6–23 bulan kurang dari 1 gram per hari.',
      },
      {
        type: 'paragraph',
        content: 'Kebutuhan natrium ini dapat dipenuhi dari bahan pangan segar. Berdasarkan Tabel Komposisi Pangan Indonesia (TKPI) Kemenkes 2020, berikut kandungan natrium per 100 gram bahan pangan segar:',
      },
      {
        type: 'list_item',
        content: '100 gram daging ayam segar mengandung natrium 109 mg',
      },
      {
        type: 'list_item',
        content: '100 gram hati ayam segar mengandung natrium 1.068 mg',
      },
      {
        type: 'list_item',
        content: '100 gram ikan teri segar mengandung natrium 554 mg',
      },
      {
        type: 'list_item',
        content: '100 gram ikan bawal mengandung natrium 129 mg',
      },
      {
        type: 'list_item',
        content: '100 gram udang segar mengandung natrium 178 mg',
      },
      {
        type: 'list_item',
        content: '100 gram telur ayam kampung mengandung natrium 190 mg',
      },
      {
        type: 'list_item',
        content: '100 gram telur ayam ras mengandung natrium 142 mg',
      },
      {
        type: 'list_item',
        content: '100 gram kacang hijau rebus mengandung natrium 447 mg',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Penyiapan MPASI dari Makanan Keluarga',
      },
      {
        type: 'paragraph',
        content: 'MPASI untuk anak usia di atas 1 tahun dapat diambil dari makanan keluarga. Namun, dalam penyiapannya, makanan tersebut perlu dipisahkan terlebih dahulu sebelum penambahan bumbu seperti gula, garam, atau penyedap rasa.',
      },
      {
        type: 'paragraph',
        content: 'Rekomendasi gizi seimbang secara umum juga menganjurkan pembatasan penggunaan gula, garam, dan minyak sehingga makanan keluarga pun seharusnya rendah gula dan garam. Pedoman global UNICEF dan WHO turut merekomendasikan untuk menghindari penambahan gula dan garam ke makanan maupun minuman siap saji di rumah.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Risiko Pemberian Gula & Garam Berlebih',
      },
      {
        type: 'callout',
        icon: '⚠️',
        content: 'Gula berlebih berkontribusi pada obesitas dan karies gigi, sedangkan ginjal bayi belum mampu mencerna garam dalam jumlah banyak sehingga kelebihan natrium berisiko mengganggu fungsi ginjal serta membentuk preferensi rasa manis dan asin seumur hidup.',
      },
    ];
  }

  // Post 0c: Penyebab Gerakan Tutup Mulut pada Anak
  if (
    pageIdOrSlug === '0c' ||
    pageIdOrSlug.includes('penyebab-gerakan-tutup-mulut-pada-anak')
  ) {
    return [
      {
        type: 'paragraph',
        content: 'Berbagai hal bisa menjadi penyebab anak melakukan gerakan tutup mulut. Berikut ini adalah beberapa alasannya:',
      },
      {
        type: 'heading',
        level: 3,
        content: '1. Takut mencoba makanan baru',
      },
      {
        type: 'paragraph',
        content: 'Sebagian anak mungkin pernah merasa takut ketika harus mencicipi makanan baru. Ini wajar terjadi karena anak memerlukan waktu untuk mengenal makanan baru sebelum berani mencobanya. Kondisi ini dapat berlangsung dalam hitungan minggu atau bulan.',
      },
      {
        type: 'heading',
        level: 3,
        content: '2. Kebiasaan menonton video sambil makan',
      },
      {
        type: 'paragraph',
        content: 'Membiarkan anak nonton video melalui gadget selama waktu makan bukanlah hal yang baik. Meski cara ini dianggap bisa membuat anak tenang, tetapi kebiasaan tersebut justru bisa menyebabkan anak lebih tertarik pada video yang diputar dibandingkan mengonsumsi makanan yang disajikan.',
      },
      {
        type: 'heading',
        level: 3,
        content: '3. Sedang mengalami tumbuh gigi',
      },
      {
        type: 'paragraph',
        content: 'Tumbuh gigi juga bisa menjadi salah satu penyebab umum anak tidak mau membuka mulutnya. Ini karena proses tumbuhnya gigi menimbulkan rasa sakit dan gusi bengkak, sehingga anak tidak nyaman ketika harus mengunyah makanan.',
      },
      {
        type: 'heading',
        level: 3,
        content: '4. Lelah mengunyah',
      },
      {
        type: 'paragraph',
        content: 'Anak yang memasuki usia 6 bulan akan menunjukkan berbagai perubahan, seperti duduk sendiri, mulai mengoceh, dan aktif mengeksplorasi lingkungan sekitarnya. Peningkatan aktivitas ini tidak jarang membuatnya lelah, bahkan tidak mau mengonsumsi makanan.',
      },
      {
        type: 'heading',
        level: 3,
        content: '5. Tidak menyukai santapan',
      },
      {
        type: 'paragraph',
        content: 'Anak kerap menilai makanan dari tekstur, warna, atau rasanya. Ada yang menyukai makanan gurih dan ada pula yang menyukai rasa asam manis.',
      },
      {
        type: 'paragraph',
        content: 'Faktor sensitivitas anak inilah yang bisa memicu gerakan tutup mulut, karena anak cenderung menolak makanan yang tidak sesuai dengan keinginannya. Kondisi ini bisa pula muncul akibat pengenalan tekstur makanan yang tidak sesuai aturan MPASI berdasarkan usia anak.',
      },
      {
        type: 'paragraph',
        content: 'Sebagai contoh, anak usia 9 bulan seharusnya beralih dari konsumsi makanan bertekstur kasar menjadi cincang halus. Pergantian tekstur yang tidak dilakukan secara perlahan dan rutin bisa saja membuat anak tidak mau makan makanan cincang.',
      },
      {
        type: 'heading',
        level: 3,
        content: '6. Makan banyak camilan',
      },
      {
        type: 'paragraph',
        content: 'Di tengah masa pertumbuhan anak, orang tua tentu ingin memberikan asupan terbaik. Namun, tidak jarang keinginan ini justru membuat anak kehilangan nafsu makan karena sudah kenyang dengan susu, jus, atau camilan yang diberikan di luar jam makan dan jumlahnya terlalu banyak. Akibat banyak makan camilan di luar waktu jam makan utama, anak menjadi tidak mau membuka mulutnya ketika waktu makan tiba.',
      },
      {
        type: 'heading',
        level: 3,
        content: '7. Kondisi medis tertentu',
      },
      {
        type: 'paragraph',
        content: 'Gerakan tutup mulut juga bisa disebabkan oleh masalah kesehatan tertentu. Misalnya, ketika bayi mengalami sembelit, perut yang terasa kembung membuat anak kehilangan nafsu makan. Selain itu, beberapa kondisi lain, seperti sakit tenggorokan, infeksi, dan gangguan menelan (disfagia) juga dapat menyebabkan gerakan tutup mulut pada anak.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Cara Terbaik Mengatasi Gerakan Tutup Mulut pada Anak',
      },
      {
        type: 'paragraph',
        content: 'Gerakan tutup mulut tentu menjadi tantangan bagi orang tua. Kekhawatiran akan asupan nutrisi anak yang tidak terpenuhi membuat orang tua perlu menerapkan berbagai cara untuk mengatasi GTM. Berikut ini adalah beberapa cara terbaik untuk menghadapi anak yang malas atau mogok makan:',
      },
      {
        type: 'list_item',
        content: 'Buat jadwal makanan utama dan camilan yang teratur, yaitu 3 kali makanan utama dan 2 kali makanan ringan atau camilan.',
      },
      {
        type: 'list_item',
        content: 'Pastikan camilan tidak diberikan saat mendekati jam makan berikutnya dan tidak terlalu banyak agar anak belum kenyang ketika jadwal makan utamanya.',
      },
      {
        type: 'list_item',
        content: 'Ciptakan lingkungan yang mendukung anak untuk makan, seperti makan bersama keluarga di meja makan.',
      },
      {
        type: 'list_item',
        content: 'Jangan memaksa anak untuk menghabisi makan, apalagi sampai memarahinya.',
      },
      {
        type: 'list_item',
        content: 'Batasi waktu makan anak, misalnya tidak lebih dari 30 menit. Jangan marahi anak bila ada sisa makanan. Biarkan ia menunggu waktu makan berikutnya serta mengenal lebih jauh rasa lapar dan kenyang.',
      },
      {
        type: 'list_item',
        content: 'Jangan biasakan anak makan sambil melakukan aktivitas lain, seperti bermain atau menonton video.',
      },
      {
        type: 'list_item',
        content: 'Sajikan makanan dalam porsi yang sesuai usianya atau tidak terlalu banyak.',
      },
      {
        type: 'list_item',
        content: 'Buatlah menu yang bervariasi untuk menarik minat anak.',
      },
      {
        type: 'list_item',
        content: 'Libatkan anak dalam proses menyiapkan makanan.',
      },
      {
        type: 'list_item',
        content: 'Biarkan anak menyentuh, menjilat, dan bermain dengan makanan sebagai proses belajar.',
      },
      {
        type: 'list_item',
        content: 'Beri kesempatan anak untuk makan sendiri, tetapi selalu pantau dan hanya beri bantuan jika diperlukan.',
      },
    ];
  }

  // Post 0b: Prinsip Dasar MPASI Menurut IDAI
  if (
    pageIdOrSlug === '0b' ||
    pageIdOrSlug.includes('prinsip-dasar-pemberian-mpasi-menurut-idai')
  ) {
    return [
      {
        type: 'paragraph',
        content: 'Prinsip dasar MPASI menurut IDAI terdiri dari tepat waktu, aman dan higienis, adekuat, dan responsif. Apa maksudnya? Simak penjelasannya di bawah ini!',
      },
      {
        type: 'heading',
        level: 3,
        content: '1. Tepat Waktu',
      },
      {
        type: 'paragraph',
        content: 'Menurut IDAI, MPASI sebaiknya mulai di usia 6 bulan. Memulai MPASI tepat waktu penting untuk mendukung tumbuh kembang si Kecil. Namun, MPASI sebaiknya diberikan saat bayi sudah menunjukkan tanda siap makan untuk memastikan gizinya benar-benar tercukupi, pencernaannya aman, dan tumbuh kembangnya tetap optimal.',
      },
      {
        type: 'heading',
        level: 3,
        content: '2. Aman dan Higienis',
      },
      {
        type: 'paragraph',
        content: 'MPASI harus aman dikonsumsi. Ayah Bunda perlu mempersiapkan dan membuat MPASI dengan cara, bahan, dan alat yang aman dan bersih agar tidak tercemar bakteri, virus, dan bahan lain yang menyebabkan masalah kesehatan.',
      },
      {
        type: 'paragraph',
        content: 'Sesuaikan tekstur MPASI dengan usia si Kecil agar tak tersedak dan menyebabkan gangguan pencernaan. Misalnya, anak yang baru memulai MPASI baru boleh mengonsumsi puree atau bubur kental.',
      },
      {
        type: 'heading',
        level: 3,
        content: '3. Bernutrisi Seimbang (Adekuat)',
      },
      {
        type: 'paragraph',
        content: 'Pemberian MPASI menurut IDAI harus mengandung gizi yang seimbang, yakni protein, zat besi, lemak, karbohidrat, vitamin, serta mineral. Seporsi MPASI harus terdiri dari protein hewani, sayur dan buah, lemak sehat, dan makanan pokok berkarbohidrat. Pastikan juga asupan kalorinya terpenuhi.',
      },
      {
        type: 'heading',
        level: 3,
        content: '4. Pemberian yang Responsif',
      },
      {
        type: 'paragraph',
        content: 'Pemberian MPASI menurut IDAI harus responsif, yaitu konsisten dan sesuai dengan respon kenyang atau lapar dari si Kecil agar pola makan sehat bisa terbentuk. Hanya berikan si Kecil makanan bergizi ketika lapar dan hentikan saat dia kenyang secara konsisten.',
      },
      {
        type: 'callout',
        icon: '💛',
        content: 'Pastikan tidak memaksa bayi makan. Bersabarlah saat memperkenalkan makanan baru karena idealnya, Ayah Bunda perlu 10–15 kali percobaan sampai ia mau makan makanan baru.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Panduan Tekstur MPASI Bertahap',
      },
      {
        type: 'paragraph',
        content: 'Pemberian tekstur MPASI menurut IDAI harus bertahap sesuai usianya. Berikut daftar tekstur yang tepat berdasarkan umur anak:',
      },
      {
        type: 'list_item',
        content: 'MPASI pertama 6 bulan: Bubur kental berasal dari makanan yang disaring hingga halus (puree).',
      },
      {
        type: 'list_item',
        content: '6–9 bulan: Puree atau makanan yang dihancurkan hingga halus (mashed).',
      },
      {
        type: 'list_item',
        content: '9–12 bulan: Makanan yang dicincang halus (minced), makanan yang dicincang kasar (chopped), dan makanan yang bisa digenggam (finger food).',
      },
      {
        type: 'list_item',
        content: '12–24 bulan: Makanan keluarga yang dihaluskan atau dicincang seperlunya.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Frekuensi & Kebutuhan Kalori MPASI',
      },
      {
        type: 'paragraph',
        content: 'Asupan zat gizi mencukupi akan mendorong pertumbuhan yang optimal. Seiring bertambahnya usia, berat, dan tinggi badan, frekuensi dan keperluan kalori MPASI pun meningkat:',
      },
      {
        type: 'list_item',
        content: 'MPASI pertama 6 bulan: 2 kali sehari, 200 kkal per hari.',
      },
      {
        type: 'list_item',
        content: '6–9 bulan: 2–3 kali makan, 1–2 kali selingan, 200 kkal per hari.',
      },
      {
        type: 'list_item',
        content: '9–12 bulan: 3–4 kali makan, 1–2 kali selingan, 300 kkal per hari.',
      },
      {
        type: 'list_item',
        content: '12–24 bulan: 3–4 kali makan, 1–2 kali selingan, 550 kkal per hari.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Tips Pemberian MPASI yang Tepat Menurut IDAI',
      },
      {
        type: 'heading',
        level: 3,
        content: '1. Jadwalkan Waktu Makan Secara Teratur',
      },
      {
        type: 'paragraph',
        content: 'Buatlah jadwal makan harian yang konsisten agar ia terbiasa makan di waktu yang tepat. Jadwal waktu makan juga penting untuk mengatur rasa lapar dan kenyang.',
      },
      {
        type: 'heading',
        level: 3,
        content: '2. Perhatikan Sinyal Lapar dan Kenyang Anak',
      },
      {
        type: 'paragraph',
        content: 'Memahami tanda lapar dan kenyang sejalan dengan prinsip pemberian MPASI responsif. Membiarkan si Kecil lapar akan membuatnya rewel dan kekurangan gizi, sedangkan memberi makan saat ia kenyang menyebabkan pemaksaan yang membuatnya stres.',
      },
      {
        type: 'paragraph',
        content: 'Tanda lapar yang harus diperhatikan:',
      },
      {
        type: 'list_item',
        content: 'Memajukan tubuhnya ke arah makanan.',
      },
      {
        type: 'list_item',
        content: 'Membuka mulut saat makanan mendekat ke tubuhnya.',
      },
      {
        type: 'list_item',
        content: 'Mencoba meraih bahkan merebut makanan di dekatnya.',
      },
      {
        type: 'list_item',
        content: 'Mengambil makanan dari sendok ke mulut.',
      },
      {
        type: 'paragraph',
        content: 'Tanda kenyang pada si Kecil:',
      },
      {
        type: 'list_item',
        content: 'Tubuh menjauhi makanan saat disuap.',
      },
      {
        type: 'list_item',
        content: 'Menelan atau mengunyah semakin lambat.',
      },
      {
        type: 'list_item',
        content: 'Menggelengkan kepala atau memalingkan wajah saat makanan mendekat.',
      },
      {
        type: 'list_item',
        content: 'Tidak fokus dengan makanan dan tertarik pada hal lain di sekitarnya.',
      },
      {
        type: 'heading',
        level: 3,
        content: '3. Ciptakan Suasana Makan yang Menyenangkan',
      },
      {
        type: 'paragraph',
        content: 'Sajikan makanan yang tampak menarik agar si Kecil semakin berminat makan dan termotivasi makan bersama keluarga. Hindari memaksa anak dan jangan terlalu sering membersihkan mulut dan tangannya saat makan—biarkan ia menyelesaikan makannya terlebih dahulu.',
      },
      {
        type: 'heading',
        level: 3,
        content: '4. Berikan Variasi Rasa, Warna, dan Tekstur',
      },
      {
        type: 'paragraph',
        content: 'Berikan berbagai macam makanan dengan tekstur bertahap, rasa, warna, dan bentuk yang beragam agar si Kecil terbiasa menikmati banyak jenis makanan, tidak pilih-pilih, serta terlatih kemampuan mengunyah dan sensoriknya.',
      },
      {
        type: 'heading',
        level: 3,
        content: '5. Tunjukkan Contoh Makan yang Baik',
      },
      {
        type: 'paragraph',
        content: 'Anak merupakan peniru ulung, Bun. Ayah Bunda perlu memberi contoh pola makan yang sehat. Bila orang di sekitarnya terbiasa makan tidak teratur dan pilih-pilih, ia pun akan melakukan hal yang sama.',
      },
    ];
  }

  // Post 0: Kapankah Waktu Pemberian MPASI yang Tepat?
  if (pageIdOrSlug === '0' || pageIdOrSlug.includes('waktu-pemberian-mpasi')) {
    return [
      {
        type: 'paragraph',
        content: 'Makanan pendamping ASI (MPASI) bisa dimulai pada saat bayi sudah menunjukkan tanda siap makan. Bayi biasanya sudah bisa mengonsumsi MPASI pada usia 6 bulan.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Tanda Bayi Sudah Siap Makan',
      },
      {
        type: 'list_item',
        content: 'Kepala sudah tegak dan stabil.',
      },
      {
        type: 'list_item',
        content: 'Sudah bisa duduk tanpa atau dengan sedikit bantuan.',
      },
      {
        type: 'list_item',
        content: 'Refleks menjulurkan lidah berkurang.',
      },
      {
        type: 'list_item',
        content: 'Tertarik jika melihat orang lain makan.',
      },
      {
        type: 'list_item',
        content: 'Mencoba meraih makanan.',
      },
      {
        type: 'list_item',
        content: 'Membuka mulut jika disodori makanan.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Tahapan Pemberian MPASI',
      },
      {
        type: 'paragraph',
        content: 'Pastikan MPASI pertama menggunakan tekstur yang sangat lembut supaya bayi cepat belajar mengunyah makanan yang lembut dan menggumpal, meskipun mereka belum memiliki gigi. Selanjutnya diperkenalkan finger food.',
      },
      {
        type: 'callout',
        icon: '🖐️',
        content: 'Finger food adalah makanan berbentuk padat berukuran sesuai genggaman bayi (seperti kue, buah, atau sayur) yang dapat dimakan sendiri tanpa dibantu. Sebaiknya mudah digigit, dikunyah, dan dipegang sendiri oleh bayi. Finger food sebaiknya diberikan pada bayi usia 8-9 bulan untuk melatih makan mandiri, keterampilan motorik halus, serta kemampuan menggigit dan mengunyah.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Jenis Makanan yang Bisa Dijadikan Finger Food',
      },
      {
        type: 'numbered_item',
        content: 'Sayuran Rebus: seperti kentang, wortel, kembang kol, brokoli, atau ubi manis. Sebaiknya dikukus atau dipanggang terlebih dahulu hingga lunak.',
      },
      {
        type: 'numbered_item',
        content: 'Buah: apel matang, pir, mangga, pepaya, alpukat matang, pisang, buah naga, dan lainnya.',
      },
      {
        type: 'numbered_item',
        content: 'Sereal: berikan camilan sereal yang mudah dipegang Si Kecil, serta pilihlah yang rendah gula dan tanpa tambahan zat pewarna.',
      },
      {
        type: 'numbered_item',
        content: 'Telur: kaya akan protein, kolin, vitamin B2, B12, dan folat yang baik untuk perkembangan bayi. Pastikan telur sudah matang sempurna karena telur setengah matang masih dapat mengandung bakteri Salmonella yang mengganggu saluran cerna.',
      },
      {
        type: 'numbered_item',
        content: 'Keju: mengandung kalsium yang baik untuk pertumbuhan tulang bayi di tahun pertamanya. Pilih keju yang bertekstur lembut, tidak berbau tajam, dan tidak lengket.',
      },
      {
        type: 'numbered_item',
        content: 'Daging: sumber zat besi yang baik untuk pertumbuhan. Disarankan memberikan daging yang sudah dimasak hingga empuk, lembut, dan disuwir.',
      },
      {
        type: 'callout',
        icon: '⚠️',
        content: 'Tips Keamanan: Setiap kali akan memberikan finger food, cicipi terlebih dahulu untuk memastikan makanan mudah digigit, potongannya pas, lembut, dan lumer di mulut. Selalu awasi dan dampingi Si Kecil saat mengonsumsi finger food untuk mencegah risiko tersedak.',
      },
    ];
  }

  // Post 1: Panduan MPASI Pertama
  if (pageIdOrSlug === '1' || pageIdOrSlug.includes('panduan-mpasi-pertama')) {
    return [
      {
        type: 'heading',
        level: 2,
        content: 'Mengapa Usia 6 Bulan Adalah Golden Standard?',
      },
      {
        type: 'paragraph',
        content: 'Memasuki usia 6 bulan (180 hari), sistem pencernaan bayi telah matang dan cadangan zat besi alami bawaan sejak lahir mulai menipis drastis. Pada titik inilah ASI perlu didampingi oleh Makanan Pendamping ASI (MPASI) yang kaya zat gizi mikro dan makro untuk mencegah stunting dan anemia defisiensi besi.',
      },
      {
        type: 'callout',
        icon: '💡',
        content: 'Rekomendasi IDAI & WHO: MPASI harus tepat waktu (usia 6 bulan), adekuat (memenuhi kebutuhan gizi makro & mikro), aman dan higienis, serta diberikan dengan cara yang responsif (responsive feeding).',
      },
      {
        type: 'heading',
        level: 2,
        content: '4 Tanda Bayi Siap Memulai MPASI',
      },
      {
        type: 'list_item',
        content: 'Mampu duduk tegak dengan sedikit atau tanpa bantuan, serta leher dan kepala sudah stabil.',
      },
      {
        type: 'list_item',
        content: 'Refleks menjulurkan lidah (extrusion reflex) berkurang drastis sehingga makanan tidak otomatis didorong keluar mulut.',
      },
      {
        type: 'list_item',
        content: 'Menunjukkan ketertarikan tinggi saat melihat orang lain makan (mencoba meraih piring, membuka mulut, atau mengunyah tiruan).',
      },
      {
        type: 'list_item',
        content: 'Koordinasi mata, tangan, dan mulut mulai berkembang untuk memasukkan benda ke mulut dengan terarah.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Komposisi Menu Lengkap: Prioritaskan Menu 4 Bintang',
      },
      {
        type: 'paragraph',
        content: 'Dulu sering ada saran memberikan menu tunggal buah atau sayur selama 14 hari pertama. Namun panduan medis terbaru IDAI menegaskan pentingnya memberikan MENU LENGKAP sejak hari pertama MPASI.',
      },
      {
        type: 'quote',
        content: 'Zat besi dari protein hewani (heme iron) seperti hati ayam, daging sapi, dan telur diserap tubuh bayi hingga 3 kali lipat lebih efektif dibandingkan zat besi nabati.',
      },
      {
        type: 'list_item',
        content: 'Karbohidrat: Beras putih/merah, kentang, ubi jalar, jagung, atau oat halus.',
      },
      {
        type: 'list_item',
        content: 'Protein Hewani (Wajib Ada): Hati ayam, daging sapi cincang, telur utuh, ikan kembung/salmon, atau ayam kampung.',
      },
      {
        type: 'list_item',
        content: 'Lemak Tambahan: Minyak kelapa, santan matang, unsalted butter, atau minyak kanola untuk mendongkrak kalori.',
      },
      {
        type: 'list_item',
        content: 'Sayuran & Buah: Wortel, brokoli, labu kuning, atau bayam sebagai perkenalan rasa dan mikronutrien.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Tekstur dan Frekuensi di Awal MPASI',
      },
      {
        type: 'paragraph',
        content: 'Untuk bayi 6 bulan, mulailah dengan tekstur puree halus atau bubur saring semi-kental (tidak encer menetes saat sendok dimiringkan). Berikan 2-3 kali makan utama sehari dengan takaran awal 2-3 sendok makan dewasa per kali makan, lalu tingkatkan bertahap sesuai respon bayi.',
      },
    ];
  }

  // Post 2: Resep Puree Alpukat & Pisang
  if (pageIdOrSlug === '2' || pageIdOrSlug.includes('resep-puree-alpukat')) {
    return [
      {
        type: 'heading',
        level: 2,
        content: 'Kombinasi Superfood Lembut untuk Pencernaan Bayi',
      },
      {
        type: 'paragraph',
        content: 'Alpukat adalah salah satu buah terbaik untuk MPASI awal karena kaya akan lemak tak jenuh tunggal yang esensial untuk perkembangan otak dan sistem saraf bayi. Dipadukan dengan manis alami pisang ambon matang, resep ini menjadi menu transisi yang sangat ramah pencernaan.',
      },
      {
        type: 'callout',
        icon: '⏱️',
        content: 'Waktu Persiapan: 5 Menit | Tekstur: Puree Lembut | Usia: 6 Bulan ke Atas | Porsi: 1 Kali Makan',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Bahan-Bahan yang Dibutuhkan',
      },
      {
        type: 'list_item',
        content: '1/2 buah alpukat mentega matang (daging buah pulen tanpa serat hitam)',
      },
      {
        type: 'list_item',
        content: '1/2 buah pisang ambon atau cavendish matang alami',
      },
      {
        type: 'list_item',
        content: '2-3 sendok makan ASI perah (ASIP) atau susu formula hangat untuk mengatur konsistensi',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Langkah-Langkah Pembuatan',
      },
      {
        type: 'numbered_item',
        content: 'Belah alpukat, buang bijinya, dan kerok daging buahnya dengan sendok bersih ke dalam mangkok.',
      },
      {
        type: 'numbered_item',
        content: 'Kupas pisang, potong kecil-kecil, lalu masukkan bersama potongan alpukat.',
      },
      {
        type: 'numbered_item',
        content: 'Lumatkan kedua bahan menggunakan garpu hingga halus atau blender sebentar untuk hasil super lembut.',
      },
      {
        type: 'numbered_item',
        content: 'Tuang ASI atau susu formula sedikit demi sedikit sambil diaduk rata sampai kekentalan yang pas.',
      },
      {
        type: 'numbered_item',
        content: 'Sajikan segera kepada si Kecil dalam kondisi segar agar tidak teroksidasi berubah warna.',
      },
    ];
  }

  // Post 3: BLW vs Spoon-Feeding
  if (pageIdOrSlug === '3' || pageIdOrSlug.includes('blw-vs-spoon')) {
    return [
      {
        type: 'heading',
        level: 2,
        content: 'Memahami Dua Filosofi Pemberian Makan Bayi',
      },
      {
        type: 'paragraph',
        content: 'Sebagai orang tua baru, salah satu keputusan paling sering didiskusikan adalah memilih metode makan. Apakah memberikan kebebasan eksplorasi dengan Baby-Led Weaning (BLW), atau menggunakan metode konvensional sendok (Spoon-Feeding) dengan tekstur bertahap?',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Kelebihan dan Tantangan Baby-Led Weaning (BLW)',
      },
      {
        type: 'paragraph',
        content: 'Pada metode BLW, bayi langsung diperkenalkan dengan finger food seukuran jari telunjuk orang dewasa dengan tekstur lunak yang mudah dihancurkan dengan gusi tanpa suapan sendok.',
      },
      {
        type: 'list_item',
        content: 'Kelebihan: Melatih motorik halus (pincer grasp), refleks mengunyah lebih cepat, dan mendorong self-regulation (bayi tahu kapan kenyang).',
      },
      {
        type: 'list_item',
        content: 'Tantangan: Area makan sangat berantakan (messy), risiko asupan kalori awal lebih sedikit, dan orang tua harus memahami perbedaan antara muntah tersedak (choking) dan refleks muntah normal (gagging).',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Kelebihan dan Tantangan Spoon-Feeding Konvensional',
      },
      {
        type: 'paragraph',
        content: 'Metode sendok dimulai dari tekstur saring halus (puree) lalu bertahap naik ke tekstur cincang halus, cincang kasar, hingga makanan keluarga.',
      },
      {
        type: 'list_item',
        content: 'Kelebihan: Orang tua dapat memastikan takaran gizi, protein hewani, dan kalori masuk dengan terukur, serta lebih minim cemas.',
      },
      {
        type: 'list_item',
        content: 'Tantangan: Risiko ketergantungan disuapi dan potensi terlambat naik tekstur jika orang tua ragu menaikkan kekasaran makanan.',
      },
      {
        type: 'callout',
        icon: '✨',
        content: 'Metode Kombinasi (Mixed Feeding): Anda tidak harus memilih satu metode secara kaku! Dokter anak banyak menyarankan kombinasi: berikan makanan utama berkalori tinggi dengan sendok, sambil menyajikan finger food lunak untuk dieksplorasi si Kecil.',
      },
    ];
  }

  // Post 4: Mengatasi GTM
  if (pageIdOrSlug === '4' || pageIdOrSlug.includes('mengatasi-gtm')) {
    return [
      {
        type: 'heading',
        level: 2,
        content: 'Mengapa Bayi Melakukan GTM (Gerakan Tutup Mulut)?',
      },
      {
        type: 'paragraph',
        content: 'Melihat anak menolak makan, memalingkan muka, menangis histeris, atau mengunci rapat mulutnya adalah mimpi buruk setiap ibu. Langkah pertama mengatasinya adalah mengidentifikasi akar penyebabnya tanpa memaksa anak.',
      },
      {
        type: 'heading',
        level: 2,
        content: '5 Penyebab Paling Sering Terjadi',
      },
      {
        type: 'numbered_item',
        content: 'Tumbuh Gigi (Teething): Gusi ngilu dan bengkak membuat sentuhan sendok atau makanan terasa sakit.',
      },
      {
        type: 'numbered_item',
        content: 'Terlalu Lama di Tekstur Halus: Bayi bosan dengan bubur saring saat sensoriknya sudah ingin mengunyah tekstur cincang.',
      },
      {
        type: 'numbered_item',
        content: 'Jadwal Minum Susu Terlalu Dekat: Bayi masih kenyang saat jam makan utama karena baru minum susu 30 menit sebelumnya.',
      },
      {
        type: 'numbered_item',
        content: 'Trauma Feeding Force: Dipaksa makan, dicekoki, atau suasana makan penuh omelan dan ketegangan.',
      },
      {
        type: 'numbered_item',
        content: 'Makanan Kurang Gurih Alami: Tidak menggunakan bumbu aromatik (bawang putih, daun salam, kaldu hewani murni).',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Penerapan Feeding Rules Rekomendasi IDAI',
      },
      {
        type: 'list_item',
        content: 'Aturan Jadwal: Buat jadwal makan teratur dan patuhi interval 2-3 jam tanpa susu atau camilan sebelum waktu makan.',
      },
      {
        type: 'list_item',
        content: 'Batasi Waktu: Maksimal 30 menit per sesi makan. Jika anak menolak setelah 10-15 menit upaya sabar, akhiri makan tanpa hukuman.',
      },
      {
        type: 'list_item',
        content: 'Bebas Distraksi: Matikan gadget, TV, dan jangan makan sambil diajak jalan-jalan keliling komplek.',
      },
      {
        type: 'callout',
        icon: '❤️',
        content: 'Kunci Utama: Sabar dan konsisten. Pemberian makan adalah proses belajar, bukan perlombaan piring bersih.',
      },
    ];
  }

  // Post 5: Meal Prep MPASI Seminggu
  if (pageIdOrSlug === '5' || pageIdOrSlug.includes('meal-prep')) {
    return [
      {
        type: 'heading',
        level: 2,
        content: 'Solusi Cerdas MPASI Padat Gizi untuk Ibu Bekerja',
      },
      {
        type: 'paragraph',
        content: 'Bagi ibu yang bekerja atau memiliki waktu terbatas, menyiapkan MPASI segar 3 kali sehari dari nol bisa sangat melelahkan. Dengan teknik food prep dan penyimpanan yang higienis, Anda tetap bisa menyajikan makanan homemade berkualitas tinggi setiap hari.',
      },
      {
        type: 'heading',
        level: 2,
        content: 'Teknik Pembagian Porsi (Batch Cooking & Freezing)',
      },
      {
        type: 'list_item',
        content: 'Stok Kaldu Tulang Sapi / Ceker Ayam: Rebus perlahan, saring lemak berlebih, lalu bekukan dalam cetakan es batu silikon bertutup food-grade.',
      },
      {
        type: 'list_item',
        content: 'Puree Protein Hewani: Rebus hati ayam atau daging cincang bersama daun salam dan bawang putih, lumatkan, lalu simpan dalam wadah kaca porsi sekali makan di freezer.',
      },
      {
        type: 'list_item',
        content: 'Potongan Sayuran Siap Rebus: Cuci bersih wortel, brokoli, atau labu, potong dadu, keringkan sempurna, lalu simpan dalam chiller kulkas (tahan 3-4 hari).',
      },
      {
        type: 'callout',
        icon: '❄️',
        content: 'Standar Suhu Freezer: Simpan pada suhu -18°C (tahan 1-2 bulan). Jangan pernah membekukan kembali makanan yang sudah dicairkan (thawed)!',
      },
    ];
  }

  // Post 6: Panduan Memilih High Chair
  return [
    {
      type: 'heading',
      level: 2,
      content: 'Mengapa High Chair Sangat Krusial untuk Keselamatan Bayi?',
    },
    {
      type: 'paragraph',
      content: 'Kursi makan bayi (high chair) bukan sekadar perabot tambahan. Postur duduk 90-90-90 (pinggul 90°, lutut 90°, dan telapak kaki menapak 90° di footrest) terbukti secara medis menurunkan risiko tersedak (choking) dan meningkatkan konsentrasi bayi saat proses makan.',
    },
    {
      type: 'heading',
      level: 2,
      content: 'Checklist Wajib Sebelum Membeli High Chair',
    },
    {
      type: 'numbered_item',
      content: 'Pijakan Kaki (Footrest) Kokoh & Adjustable: Menopang kaki agar sirkulasi darah lancar dan diafragma pernapasan stabil.',
    },
    {
      type: 'numbered_item',
      content: 'Sabuk Pengaman (5-Point Harness): Mengunci bayi dengan aman agar tidak tergelincir atau berdiri tiba-tiba.',
    },
    {
      type: 'numbered_item',
      content: 'Meja Makan (Tray) yang Mudah Dicuci: Bahan food-grade BPA-free tanpa celah sempit yang memerangkap sisa makanan basi.',
    },
    {
      type: 'numbered_item',
      content: 'Struktur Kaki Kursi Segitiga Stabil: Anti-guling saat bayi bergerak aktif di kursi.',
    },
    {
      type: 'callout',
      icon: '💡',
      content: 'Tips Hemat: Kursi makan plastik sederhana tetap sangat fungsional asalkan dipasangi footrest modifikasi jika belum memiliki pijakan kaki bawaan pabrik.',
    },
  ];
}
