import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import * as XLSX from 'xlsx';

export interface CsvData {
  headers: string[];
  rows: Record<string, string>[];
}

@Injectable({
  providedIn: 'root'
})
export class CsvUploadService {
  private csvDataSubject = new BehaviorSubject<CsvData | null>(null);
  csvData$ = this.csvDataSubject.asObservable();

  private errorSubject = new BehaviorSubject<string | null>(null);
  error$ = this.errorSubject.asObservable();

  constructor() {}

  parseCsvFile(file: File): void {
    try {
      const reader = new FileReader();

      reader.onload = (event) => {
        try {
          const content = event.target?.result as string;
          const csvData = this.parseCsvContent(content);
          this.csvDataSubject.next(csvData);
          this.errorSubject.next(null);
        } catch (error) {
          this.errorSubject.next('Erro ao processar o arquivo CSV');
          this.csvDataSubject.next(null);
        }
      };

      reader.onerror = () => {
        this.errorSubject.next('Erro ao ler o arquivo');
        this.csvDataSubject.next(null);
      };

      reader.readAsText(file);
    } catch (error) {
      this.errorSubject.next('Erro ao fazer o upload do arquivo');
      this.csvDataSubject.next(null);
    }
  }

  private parseCsvContent(content: string): CsvData {
    // normalize newlines and remove weird replacement chars
    let raw = content.replace(/\r/g, "");
    raw = raw.replace(/\uFFFD/g, " ").replace(/�/g, " ");

    const originalLines = raw.split('\n');

    // helper: split CSV line respecting quotes and chosen delimiter
    // preserves empty cells ("") and avoids aggressive trimming of quoted content
    const splitCSV = (line: string, delimiter: string) => {
      const cols: string[] = [];
      let cur = '';
      let inQuotes = false;
      let isQuoted = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
            continue;
          }
          inQuotes = !inQuotes;
          isQuoted = true;
          cur += ch;
          continue;
        }
        if (ch === delimiter && !inQuotes) {
          // trim only if not quoted; preserve exact content of quoted cells
          const cellValue = isQuoted ? cur : cur.trim();
          cols.push(cellValue);
          cur = '';
          isQuoted = false;
          continue;
        }
        cur += ch;
      }
      const cellValue = isQuoted ? cur : cur.trim();
      cols.push(cellValue);
      return cols;
    };

    // use semicolon as delimiter to match comportamento do reconstruir.js
    const delimiter = ';';

    // heurística: detectar primeira linha de dado (linha de registro) similar ao reconstruir.js
    const isLikelyRecordLine = (line: string) => {
      if (!line || !line.trim()) return false;
      const l = line.trimLeft();
      if (/^\d+\s*(;|,|\")/.test(l)) return true;
      const toks = splitCSV(line, delimiter);
      // check first non-empty token
      for (const tok of toks) {
        const clean = tok === '""' ? '' : tok.replace(/"/g, '').trim();
        if (clean) {
          if (/^\d+$/.test(clean)) return true;
          break; // stop after first non-empty token
        }
      }
      return false;
    };

    let firstRecordLineIdx = -1;
    for (let i = 0; i < originalLines.length; i++) {
      if (isLikelyRecordLine(originalLines[i])) {
        firstRecordLineIdx = i;
        break;
      }
    }

    if (firstRecordLineIdx === -1) {
      // fallback: line with most tokens
      let maxTokens = 0, maxIdx = -1;
      for (let i = 0; i < originalLines.length; i++) {
        const t = splitCSV(originalLines[i], delimiter).length;
        if (t > maxTokens) { maxTokens = t; maxIdx = i; }
      }
      firstRecordLineIdx = maxIdx === -1 ? 0 : maxIdx;
    }

    // header lines are lines before the first record line
    const headerLines: string[] = [];
    for (let i = 0; i < firstRecordLineIdx; i++) {
      if (originalLines[i].trim() === '') continue;
      headerLines.push(originalLines[i].trim());
    }

    const dataRawLines = originalLines.slice(firstRecordLineIdx);

    // Find the line that looks like a header (has multiple columns with names, not a data line)
    // This line should have most columns separated by delimiter
    let headerLineWithMostCols = '';
    let maxHeaderCols = 0;
    for (let i = 0; i < firstRecordLineIdx; i++) {
      if (originalLines[i].indexOf(delimiter) >= 0) {
        const cols = splitCSV(originalLines[i], delimiter);
        if (cols.length > maxHeaderCols) {
          maxHeaderCols = cols.length;
          headerLineWithMostCols = originalLines[i];
        }
      }
    }
    // If no header line found with delimiter, check in headerLines
    if (!headerLineWithMostCols) {
      for (const hl of headerLines) {
        if (hl.indexOf(delimiter) >= 0) {
          const cols = splitCSV(hl, delimiter);
          if (cols.length > maxHeaderCols) {
            maxHeaderCols = cols.length;
            headerLineWithMostCols = hl;
          }
        }
      }
    }

    const correctModalCols = maxHeaderCols > 0 ? maxHeaderCols : 0;

    // Transform each data line into tokens (each complete line is ONE row, split by delimiter)
    const rowsTokens: string[][] = [];
    for (let ln of dataRawLines) {
      if (!ln || !ln.trim()) continue;
      const t = splitCSV(ln, delimiter);
      if (t.length === 1 && t[0] === '') continue;
      rowsTokens.push(t);
    }

    // Determine modalCols: prefer the count from header line, or detect from data
    let modalCols = correctModalCols > 0 ? correctModalCols : 0;
    if (modalCols === 0) {
      const colCounts: Record<number, number> = {};
      for (let r of rowsTokens) {
        const c = r.length;
        colCounts[c] = (colCounts[c] || 0) + 1;
        if (colCounts[c] > (colCounts[modalCols] || 0)) modalCols = c;
      }
    }
    if (modalCols === 0) modalCols = 1;

    // normalize rows to modalCols (pad with empty strings)
    const normalizedRows = rowsTokens.map(r => {
      const copy = r.slice(0, modalCols);
      while (copy.length < modalCols) copy.push('');
      // remove surrounding quotes from each cell, but preserve "" (empty quoted cell)
      return copy.map(cell => {
        if (cell === '""') return '""'; // preserve empty quoted cells
        return cell.replace(/^"(.*)"$/s, '$1');
      });
    });

    // build headers: use headerLineWithMostCols if found, otherwise fallback
    let headers: string[] = [];
    if (headerLineWithMostCols) {
      headers = splitCSV(headerLineWithMostCols, delimiter).map(h => {
        if (h === '""') return '""';
        return h.replace(/^"(.*)"$/s, '$1');
      });
    } else if (headerLines.length > 0) {
      // fallback: find header line whose token count equals modalCols, or the one with max tokens
      let chosenHeaderLine = headerLines[0];
      let bestMatchScore = -1;
      for (const hl of headerLines) {
        const toks = splitCSV(hl, delimiter);
        const score = toks.length === modalCols ? 1000 : toks.length; // prefer exact matches
        if (score > bestMatchScore) {
          bestMatchScore = score;
          chosenHeaderLine = hl;
        }
      }
      headers = splitCSV(chosenHeaderLine, delimiter).map(h => {
        if (h === '""') return '""';
        return h.replace(/^"(.*)"$/s, '$1');
      });
    }
    
    // normalize header length to modalCols
    if (headers.length < modalCols) {
      const missing = modalCols - headers.length;
      for (let i = 0; i < missing; i++) headers.push(`col_${headers.length + 1}`);
    } else if (headers.length > modalCols) {
      headers = headers.slice(0, modalCols);
    }
    
    // If still no headers, generate generic ones
    if (headers.length === 0) {
      for (let i = 0; i < modalCols; i++) headers.push(`col_${i + 1}`);
    }

    // Build reconstructed rows that include headerLines (as rows) followed by normalized data rows
    const reconstructedRowsArr: string[][] = [];

    // Parse headerLines into token arrays and add to reconstructedRowsArr (preserve order)
    for (const hl of headerLines) {
      if (hl.indexOf(delimiter) >= 0) {
        const toks = splitCSV(hl, delimiter).map(t => {
          if (t === '""') return '""'; // preserve empty quoted cells
          return t.replace(/^"(.*)"$/s, '$1');
        });
        // pad to modalCols
        while (toks.length < modalCols) toks.push('');
        if (toks.length > modalCols) toks.splice(modalCols);
        reconstructedRowsArr.push(toks);
      } else {
        // single-line header without delimiter: put text in first column
        const row = new Array(modalCols).fill('');
        row[0] = hl;
        reconstructedRowsArr.push(row);
      }
    }

    // append normalized data rows
    for (const nr of normalizedRows) {
      reconstructedRowsArr.push(nr);
    }

    // Set chosenHeaders based on what we found
    let chosenHeaders = headers;
    if ((!chosenHeaders || chosenHeaders.length === 0) && reconstructedRowsArr.length > 0) {
      // generate generic as fallback
      chosenHeaders = [];
      for (let i = 0; i < modalCols; i++) chosenHeaders.push(`col_${i + 1}`);
    }

    // map reconstructedRowsArr to objects using chosenHeaders
    const rows: Record<string, string>[] = reconstructedRowsArr.map(r => {
      const obj: Record<string, string> = {};
      for (let i = 0; i < chosenHeaders.length; i++) {
        obj[chosenHeaders[i]] = r[i] || '';
      }
      return obj;
    });

    return { headers: chosenHeaders, rows };
  }

  clearData(): void {
    this.csvDataSubject.next(null);
    this.errorSubject.next(null);
  }

  exportToXlsx(fileName?: string): void {
    const data = this.csvDataSubject.getValue();
    if (!data) return;

    const ws = XLSX.utils.json_to_sheet(data.rows, { header: data.headers });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');

    const name = fileName || 'data.xlsx';
    try {
      XLSX.writeFile(wb, name);
    } catch (e) {
      // fallback: create blob and trigger download
      const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { type: 'application/octet-stream' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      window.URL.revokeObjectURL(url);
    }
  }

  exportToCsv(fileName?: string): void {
    const data = this.csvDataSubject.getValue();
    if (!data) return;

    // Build CSV lines: headers first, then rows
    const csvLines: string[] = [];
    
    // Add header row
    const headerLine = data.headers
      .map(h => {
        // Quote fields that contain semicolons, quotes, or newlines
        if (h.includes(';') || h.includes('"') || h.includes('\n')) {
          return '"' + h.replace(/"/g, '""') + '"';
        }
        return h;
      })
      .join(';');
    csvLines.push(headerLine);

    // Add data rows
    for (const row of data.rows) {
      const rowLine = data.headers
        .map(header => {
          const value = row[header] || '';
          // Handle "" (empty quoted cells) specially
          if (value === '""') return '""';
          // Quote fields that contain semicolons, quotes, or newlines
          if (value.includes(';') || value.includes('"') || value.includes('\n')) {
            return '"' + value.replace(/"/g, '""') + '"';
          }
          return value;
        })
        .join(';');
      csvLines.push(rowLine);
    }

    // Create blob and download
    const csvContent = csvLines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'data.csv';
    a.click();
    window.URL.revokeObjectURL(url);
  }
}

