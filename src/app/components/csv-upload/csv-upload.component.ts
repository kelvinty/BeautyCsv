import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CsvUploadService, CsvData } from '../../services/csv-upload.service';

@Component({
  selector: 'app-csv-upload',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './csv-upload.component.html',
  styleUrl: './csv-upload.component.scss'
})
export class CsvUploadComponent {
  private csvUploadService = inject(CsvUploadService);

  fileName = signal<string | null>(null);
  csvData = signal<CsvData | null>(null);
  error = signal<string | null>(null);
  isLoading = signal(false);

  constructor() {
    this.csvUploadService.csvData$.subscribe(data => {
      this.csvData.set(data);
    });

    this.csvUploadService.error$.subscribe(error => {
      this.error.set(error);
    });
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files;

    if (!files || files.length === 0) {
      return;
    }

    const file = files[0];

    // Validar tipo de arquivo
    if (!file.name.endsWith('.csv')) {
      this.error.set('Por favor, selecione um arquivo .csv');
      return;
    }

    this.isLoading.set(true);
    this.fileName.set(file.name);

    // Simular delay para mostrar loading
    setTimeout(() => {
      this.csvUploadService.parseCsvFile(file);
      this.isLoading.set(false);
    }, 500);
  }

  clearFile(): void {
    this.fileName.set(null);
    this.csvData.set(null);
    this.error.set(null);

    // Limpar input
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    if (input) {
      input.value = '';
    }

    this.csvUploadService.clearData();
  }

  downloadCsvAsJson(): void {
    if (!this.csvData()) {
      return;
    }

    const jsonData = JSON.stringify(this.csvData(), null, 2);
    const blob = new Blob([jsonData], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.fileName()?.replace('.csv', '')}.json`;
    a.click();
    window.URL.revokeObjectURL(url);
  }

  downloadXlsx(): void {
    if (!this.csvData()) return;
    const base = this.fileName() ? this.fileName()!.replace(/\.csv$/i, '') : 'data';
    const filename = `${base}.xlsx`;
    this.csvUploadService.exportToXlsx(filename);
  }

  downloadCsv(): void {
    if (!this.csvData()) return;
    const base = this.fileName() ? this.fileName()!.replace(/\.csv$/i, '') : 'data';
    const filename = `${base}_beauty.csv`;
    this.csvUploadService.exportToCsv(filename);
  }

  get visibleRows(): Record<string, string>[] {
    const data = this.csvData();
    return data?.rows || [];
  }

  get totalRows(): number {
    return this.csvData()?.rows.length || 0;
  }
}
