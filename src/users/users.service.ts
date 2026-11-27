import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly repository: Repository<User>,
  ) {}

  async create(payload: Partial<User>) {
    const saved = await this.repository.save(payload);
    return this.stripPassword(saved);
  }

  async findAll() {
    const users = await this.repository.find();
    return users.map((user) => this.stripPassword(user));
  }

  async findOne(id: number) {
    const user = await this.repository.findOneBy({ iduser: id });
    return user ? this.stripPassword(user) : null;
  }

  update(id: number, payload: Partial<User>) {
    return this.repository.update(id, payload);
  }

  remove(id: number) {
    return this.repository.delete(id);
  }

  private stripPassword(user: User): Omit<User, 'password'> {
    const { password: _password, ...safeUser } = user;
    return safeUser;
  }
}
