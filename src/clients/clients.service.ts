import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Client } from '../entities/client.entity';

@Injectable()
export class ClientsService {
  constructor(
    @InjectRepository(Client)
    private readonly repository: Repository<Client>,
  ) {}

  async create(payload: Partial<Client>) {
    const saved = await this.repository.save(payload);
    return this.stripPassword(saved);
  }

  async findAll() {
    const clients = await this.repository.find();
    return clients.map((client) => this.stripPassword(client));
  }

  async findOne(id: number) {
    const client = await this.repository.findOneBy({ idclient: id });
    return client ? this.stripPassword(client) : null;
  }

  findByEmail(email: string) {
    return this.repository.findOneBy({ email });
  }

  findByLoginIdentifier(identifier: string) {
    const normalized = identifier.trim();
    return this.repository.findOne({
      where: [{ email: normalized.toLowerCase() }, { code_client: normalized }],
    });
  }

  async update(id: number, payload: Partial<Client>) {
    if (payload.mot_de_passe !== undefined && payload.mot_de_passe !== null) {
      const isAlreadyHashed =
        payload.mot_de_passe.startsWith('$2a$') ||
        payload.mot_de_passe.startsWith('$2b$') ||
        payload.mot_de_passe.startsWith('$2y$');
      payload.mot_de_passe = isAlreadyHashed
        ? payload.mot_de_passe
        : await bcrypt.hash(payload.mot_de_passe.trim(), 10);
    }
    return this.repository.update(id, payload);
  }

  remove(id: number) {
    return this.repository.delete(id);
  }

  private stripPassword(client: Client): Omit<Client, 'mot_de_passe'> {
    const { mot_de_passe: _password, ...safeClient } = client;
    return safeClient;
  }
}
