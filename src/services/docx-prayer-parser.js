const zlib = require("node:zlib");
const { errors } = require("../errors/app-error");

const signatures = {
  eocd: 0x06054b50,
  central: 0x02014b50,
  local: 0x04034b50,
};

function invalidDocx(message = "Файл не является корректным DOCX") {
  return errors.badRequest("PRAYER_IMPORT_DOCX_INVALID", message);
}

function findEocd(buffer) {
  const minimum = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === signatures.eocd) return offset;
  }
  throw invalidDocx();
}

function readZipEntries(buffer) {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== signatures.local)
    throw invalidDocx("DOCX должен быть ZIP-контейнером OpenXML");
  const eocd = findEocd(buffer);
  const count = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  let offset = buffer.readUInt32LE(eocd + 16);
  if (count > 5000 || centralSize > 32 * 1024 * 1024)
    throw invalidDocx("DOCX содержит слишком много ZIP-записей");
  const entries = new Map();
  let expandedSize = 0;
  for (let index = 0; index < count; index += 1) {
    if (
      offset + 46 > buffer.length ||
      buffer.readUInt32LE(offset) !== signatures.central
    )
      throw invalidDocx();
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer
      .subarray(offset + 46, offset + 46 + nameLength)
      .toString("utf8");
    expandedSize += uncompressedSize;
    if (expandedSize > 64 * 1024 * 1024)
      throw invalidDocx("Распакованный DOCX превышает допустимый размер");
    entries.set(name, {
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return {
    has: (name) => entries.has(name),
    read(name) {
      const entry = entries.get(name);
      if (!entry) throw invalidDocx(`В DOCX отсутствует ${name}`);
      const local = entry.localOffset;
      if (
        local + 30 > buffer.length ||
        buffer.readUInt32LE(local) !== signatures.local
      )
        throw invalidDocx();
      const nameLength = buffer.readUInt16LE(local + 26);
      const extraLength = buffer.readUInt16LE(local + 28);
      const start = local + 30 + nameLength + extraLength;
      const compressed = buffer.subarray(start, start + entry.compressedSize);
      let result;
      if (entry.method === 0) result = compressed;
      else if (entry.method === 8) result = zlib.inflateRawSync(compressed);
      else throw invalidDocx("DOCX использует неподдерживаемый метод сжатия");
      if (result.length !== entry.uncompressedSize) throw invalidDocx();
      return result;
    },
  };
}

const decodeXml = (value) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

function paragraphsFromXml(xml) {
  return [...xml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)]
    .map(([paragraph]) => {
      const style =
        /<w:pStyle\b[^>]*w:val="([^"]+)"/.exec(paragraph)?.[1] ?? "Normal";
      const text = [...paragraph.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)]
        .map((match) => decodeXml(match[1]))
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      return { style, text };
    })
    .filter((paragraph) => paragraph.text);
}

function slug(value) {
  const transliteration = {
    а: "a",
    б: "b",
    в: "v",
    г: "g",
    д: "d",
    е: "e",
    ё: "e",
    ж: "zh",
    з: "z",
    и: "i",
    й: "i",
    к: "k",
    л: "l",
    м: "m",
    н: "n",
    о: "o",
    п: "p",
    р: "r",
    с: "s",
    т: "t",
    у: "u",
    ф: "f",
    х: "h",
    ц: "c",
    ч: "ch",
    ш: "sh",
    щ: "sch",
    ъ: "",
    ы: "y",
    ь: "",
    э: "e",
    ю: "yu",
    я: "ya",
  };
  const normalized = [...value.normalize("NFKD").toLowerCase()]
    .map((character) => transliteration[character] ?? character)
    .join("")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 140);
  return normalized || "category";
}

function parseDocxPrayerTree(buffer) {
  const zip = readZipEntries(buffer);
  if (!zip.has("[Content_Types].xml") || !zip.has("word/document.xml"))
    throw invalidDocx("ZIP-файл не содержит обязательные части DOCX");
  const contentTypes = zip.read("[Content_Types].xml").toString("utf8");
  if (!/wordprocessingml\.document\.main\+xml/i.test(contentTypes))
    throw invalidDocx("Файл не является документом WordprocessingML");
  const paragraphs = paragraphsFromXml(
    zip.read("word/document.xml").toString("utf8"),
  );
  const roots = [];
  const categoryStack = [];
  let prayer = null;

  const finishPrayer = () => {
    if (!prayer) return;
    prayer.body = prayer.bodyParts.join("\n\n").trim();
    delete prayer.bodyParts;
    if (!prayer.body)
      throw invalidDocx(`У молитвы «${prayer.name}» отсутствует текст`);
    prayer = null;
  };

  for (const paragraph of paragraphs) {
    const heading = /^(?:Heading|Заголовок)\s*([1-3])$/i.exec(
      paragraph.style,
    )?.[1];
    if (heading === "1" || heading === "2") {
      finishPrayer();
      const depth = Number(heading) - 1;
      const category = {
        name: paragraph.text,
        slug: slug(paragraph.text),
        description: "",
        sortOrder: 10,
        prayers: [],
        categories: [],
      };
      if (depth === 0) roots.push(category);
      else {
        const parent = categoryStack[depth - 1];
        if (!parent)
          throw invalidDocx(
            "Заголовок категории второго уровня не имеет родителя",
          );
        parent.categories.push(category);
      }
      categoryStack[depth] = category;
      categoryStack.length = depth + 1;
      continue;
    }
    if (heading === "3" || /^(?:Title|Название)$/i.test(paragraph.style)) {
      finishPrayer();
      const category = categoryStack.at(-1);
      if (!category)
        throw invalidDocx("Заголовок молитвы не находится внутри категории");
      prayer = {
        name: paragraph.text,
        bodyParts: [],
        sortOrder: (category.prayers.length + 1) * 10,
      };
      category.prayers.push(prayer);
      continue;
    }
    if (prayer) prayer.bodyParts.push(paragraph.text);
  }
  finishPrayer();
  if (
    !roots.length ||
    !roots.some(
      (category) => category.prayers.length || category.categories.length,
    )
  )
    throw invalidDocx(
      "DOCX должен использовать Heading 1/2 для категорий и Heading 3 для названий молитв",
    );
  return {
    schemaVersion: 1,
    kind: "prayer-catalog",
    categories: roots,
  };
}

module.exports = { parseDocxPrayerTree, readZipEntries };
