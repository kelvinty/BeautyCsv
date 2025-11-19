import { Routes } from '@angular/router';
import { CsvUploadComponent } from './components/csv-upload/csv-upload.component';

export const routes: Routes = [
  {
    path: '',
    component: CsvUploadComponent
  },
  {
    path: 'upload',
    component: CsvUploadComponent
  }
];
