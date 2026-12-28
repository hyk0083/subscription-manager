import { ConflictException } from '@nestjs/common';
import { UserRole, UserStatus } from '@prisma/client';
import { validate } from 'class-validator';
import { UsersService } from './users.service';
import { EditUserDto } from './dto/edit-user.dto';

const user = {
  findUnique: jest.fn(), count: jest.fn(), update: jest.fn(), delete: jest.fn(), create: jest.fn(),
};
const service = new UsersService({ user, $transaction: (f: Function) => f({user}) } as never);
beforeEach(() => {
  jest.clearAllMocks();
  user.findUnique.mockResolvedValue({id:'a',role:'ADMIN',status:'ACTIVE'});
  user.count.mockResolvedValue(0);
});

it('protects the last enabled admin from all three removal paths',async()=>{
  await expect(service.edit('a',{role:UserRole.USER})).rejects.toThrow(ConflictException);
  await expect(service.setStatus('a',UserStatus.DISABLED)).rejects.toThrow(ConflictException);
  await expect(service.remove('a')).rejects.toThrow(ConflictException);
  expect(user.count).toHaveBeenCalledWith({where:{role:'ADMIN',status:'ACTIVE',id:{not:'a'}}});
  expect(user.update).not.toHaveBeenCalled();
  expect(user.delete).not.toHaveBeenCalled();
});
it('changes role without touching password or exposing credentials',async()=>{
  user.count.mockResolvedValue(1);
  await service.edit('a',{role:UserRole.USER});
  expect(user.update.mock.calls[0][0].data).toEqual({role:'USER'});
  expect(user.update.mock.calls[0][0].select.passwordHash).toBeUndefined();
  user.findUnique.mockResolvedValue({id:'b',role:'USER',status:'ACTIVE'});
  await service.edit('b',{role:UserRole.ADMIN});
  expect(user.update.mock.calls[1][0].data).toEqual({role:'ADMIN'});
});
it('rejects invalid roles, nulls and short passwords', async()=>{
  for(const values of [{role:'root'},{role:null},{password:'123'},{password:null}])
    expect((await validate(Object.assign(new EditUserDto(),values))).length).toBeGreaterThan(0);
});
it('updates both fields in one write and hashes the new password',async()=>{
  const password='example-for-test';
  await service.edit('a',{role:UserRole.ADMIN,password});
  expect(user.update).toHaveBeenCalledTimes(1);
  expect(user.update.mock.calls[0][0].data).toEqual({role:'ADMIN',passwordHash:expect.stringMatching(/^\$2/)});
});
