// ASCII 影格檔的讀取與還原（純函式，不碰 DOM，Node 也能執行）
//
// 檔案格式（文字檔）：
//   第 1 行：SLABFRAMES 1 <欄數> <列數> <張數> <每秒張數> <循環秒數>
//   第 1 張：一行 F，接著 <列數> 行完整字元
//   第 2 張起：一行 D，接著若干行 <列>,<欄>,<新字元>（只記有變動的一小段，欄位與列從 0 起算）
// 每一張都是接在前一張後面還原，所以要照順序還原

/**
 * 讀取影格檔
 * @param {string} text 影格檔全文
 * @returns {{columns: number, rows: number, framesPerSecond: number, cycleSeconds: number, frames: string[][]}} 每一張是「每列一個字串」的陣列
 */
export function parseFrames(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const [magic, version, columns, rows, count, framesPerSecond, cycleSeconds] = lines[0].split(' ');
  if (magic !== 'SLABFRAMES' || version !== '1') throw new Error('Unknown ship frames file.');
  const columnCount = Number(columns);
  const rowCount = Number(rows);
  const frames = [];
  let cursor = 1;
  let current;
  while (cursor < lines.length && frames.length < Number(count)) {
    const marker = lines[cursor++];
    if (marker === 'F') {
      current = lines.slice(cursor, cursor + rowCount);
      cursor += rowCount;
    } else if (marker === 'D') {
      current = [...current];
      while (cursor < lines.length && /^\d/.test(lines[cursor])) {
        const [row, column, ...rest] = lines[cursor++].split(',');
        const changed = rest.join(',');
        const rowIndex = Number(row);
        const columnIndex = Number(column);
        current[rowIndex] = current[rowIndex].slice(0, columnIndex) + changed + current[rowIndex].slice(columnIndex + changed.length);
      }
    } else {
      throw new Error(`Bad ship frames marker at line ${cursor}.`);
    }
    frames.push(current);
  }
  if (frames.length !== Number(count) || current.some(line => line.length !== columnCount)) throw new Error('Ship frames file is incomplete.');
  return { columns: columnCount, rows: rowCount, framesPerSecond: Number(framesPerSecond), cycleSeconds: Number(cycleSeconds), frames };
}
