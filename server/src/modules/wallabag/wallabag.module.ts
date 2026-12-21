import { Module } from '@nestjs/common';
import { WallabagController } from './wallabag.controller';
import { WallabagRepository } from './wallabag.repository';
import { WallabagService } from './wallabag.service';
import { WallabagClientService } from './wallabag-client.service';
@Module({ controllers: [WallabagController], providers: [WallabagClientService, WallabagRepository, WallabagService] })
export class WallabagModule {}
