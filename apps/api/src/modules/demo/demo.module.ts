import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/index.js';
import { DemoController } from './demo.controller.js';

@Module({ imports: [AdminModule], controllers: [DemoController] })
export class DemoModule {}
