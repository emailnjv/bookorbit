import 'reflect-metadata';

import { MODULE_METADATA } from '@nestjs/common/constants';

import { LibraryScopeModule } from '../../common/library-scope/library-scope.module';
import { BookCoverStoreModule } from '../book-cover-store/book-cover-store.module';
import { NotebookController } from './notebook.controller';
import { NotebookModule } from './notebook.module';
import { NotebookRepository } from './notebook.repository';
import { NotebookService } from './notebook.service';

describe('NotebookModule', () => {
  it('registers its controller and providers and imports library access and covers', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, NotebookModule)).toEqual(expect.arrayContaining([LibraryScopeModule, BookCoverStoreModule]));
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, NotebookModule)).toEqual([NotebookController]);
    expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, NotebookModule)).toEqual(expect.arrayContaining([NotebookService, NotebookRepository]));
  });
});
